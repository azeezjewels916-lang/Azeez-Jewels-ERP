
import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  Trash2,
  Search,
  ScanLine,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Printer,
  X,
  FileText,
  Eye,
  CheckCircle,
  RefreshCw,
  Tag,
  Sparkles
} from 'lucide-react';
import { Input, Button, Select, Card, toast } from '../components/UIComponents';
import { BillItem, PaymentRecord, Customer } from '../types';
import { supabase } from '../supabaseClient';
import { generateBillNo, createBill, createBillItems, updateBill, createCustomer, searchCustomers, deductInventoryStock } from '../db';
import { InvoicePrint } from '../components/InvoicePrint';
import { ExchangePrint } from '../components/ExchangePrint';
import { SilverBillPrint } from '../components/SilverBillPrint';
import { NosePinBillPrint } from '../components/NosePinBillPrint';

// --- HELPERS ---

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(amount);

const numberToWords = (num: number): string => {
  if (num === 0) return "Zero Rupees Only";
  return `Rupees ${num.toFixed(0)} Only`;
};

const roundToWhole = (num: number) => Math.round(num);

interface SalesBillProps {
  billId?: string;
  onClearEdit?: () => void;
}

export const SalesBill: React.FC<SalesBillProps> = ({ billId, onClearEdit }) => {
  // --- AUTH / CONTEXT STATE ---
  const [staffId, setStaffId] = useState<string>('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const userJson = localStorage.getItem('user');
    if (userJson) {
      try {
        const user = JSON.parse(userJson);
        if (user.id) setStaffId(user.id);
      } catch (err) {
        console.error('Error parsing user data:', err);
      }
    }
  }, []);

  const resetForm = () => {
    setBillNo('');
    setVoucherNo('');
    setBillDate(new Date().toISOString().split('T')[0]);
    setCustomer(null);
    setItems([]);
    setOldGoldExchange({
      weight: 0, weightInput: '', purity: '', rate: 0, rateInput: '', total: 0, hsn_code: '7113', particulars: ''
    });
    setOldSilverExchange({
      particulars: '', weight: 0, weightInput: '', purity: '', rate: 0, rateInput: '', amountInput: '', total: 0
    });
    setDiscountInput('');
    setMcValueAdded({ weight: 0, weightInput: '', rate: 0, rateInput: '', total: 0 });
    setPaymentMethods([]);
    setAmountPayableInput('');
    setIsOldGoldOpen(false);
    setIsOldSilverOpen(false);
  };

  useEffect(() => {
    const loadBillData = async () => {
      if (!billId) {
        resetForm();
        try {
          const nextNo = await generateBillNo();
          setBillNo(nextNo);
          const nextVNo = await generateBillNo();
          setVoucherNo(nextVNo);
        } catch (err) {
          console.error("Error fetching bill number:", err);
        }
        return;
      }

      try {
        setLoading(true);
        // Load bill
        const { data: bill, error: billError } = await supabase
          .from('bills')
          .select('*, customers(*)')
          .eq('id', billId)
          .single();

        if (billError) throw billError;

        // Load items
        const { data: billItems, error: itemsError } = await supabase
          .from('bill_items')
          .select('*')
          .eq('bill_id', billId)
          .order('sl_no', { ascending: true });

        if (itemsError) throw itemsError;

        // Set state
        setBillNo(bill.bill_no);
        setBillDate(bill.bill_date);

        // Normalize sale type for UI compatibility
        const rawType = (bill.sale_type || '').toUpperCase();
        const normalizedType = (rawType === 'NOGST' || rawType === 'NONGST' || rawType === 'NON_GST') ? 'NON GST' : rawType;
        setSaleType(normalizedType as 'GST' | 'NON GST');

        setCustomer(bill.customers as Customer);

        // Handle items
        const formattedItems: BillItem[] = (billItems || [])
          .filter(item => item.item_name !== 'Value Added / MC')
          .map(item => ({
            id: item.id,
            inventory_item_id: item.inventory_item_id || null,
            category: item.category || '',
            barcode: item.barcode || '',
            item_name: item.item_name,
            weight: item.weight,
            gross_weight: item.gross_weight || item.weight,
            net_weight: item.net_weight || item.weight,
            huid: item.huid || '',
            rate: item.rate,
            making_charges: item.making_charges,
            gst_rate: 0,
            line_total: item.line_total,
            metal_type: item.metal_type,
            hsn_code: item.hsn_code || '711319',
            purity: item.purity || 'Standard'
          }));
        setItems(formattedItems);

        // Handle Value Added / MC
        const mcItem = billItems?.find(item => item.item_name === 'Value Added / MC');
        if (mcItem) {
          setMcValueAdded({
            weight: mcItem.weight,
            weightInput: mcItem.weight?.toString() || '',
            rate: mcItem.rate,
            rateInput: mcItem.rate?.toString() || '',
            total: mcItem.line_total
          });
        }

        // Handle Discount
        if (bill.discount && parseFloat(bill.discount) > 0) {
          setDiscountInput(bill.discount.toString());
        } else {
          setDiscountInput('');
        }

        // Handle Payments
        if (bill.payment_method) {
          try {
            const payments = JSON.parse(bill.payment_method);
            setPaymentMethods(payments);
          } catch (e) {
            console.error("Error parsing payments", e);
          }
        }

        toast({ title: "Bill Loaded", description: `Editing ${bill.bill_no}` });
      } catch (err: any) {
        console.error("Error loading bill:", err);
        toast({ title: "Error", description: "Failed to load bill data", variant: 'destructive' });
      } finally {
        setLoading(false);
      }
    };

    loadBillData();
  }, [billId]);

  // --- PRINT / PREVIEW STATE ---
  const [activePrintView, setActivePrintView] = useState<'invoice' | 'exchange' | 'silver' | 'nosepin'>('invoice');
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [exchangeValuePct, setExchangeValuePct] = useState('40%');
  const [returnValuePct, setReturnValuePct] = useState('50%');

  // --- CUSTOMER STATE ---
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerMatches, setCustomerMatches] = useState<Customer[]>([]);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [showAddCustomerForm, setShowAddCustomerForm] = useState(false);
  const [newCustomerData, setNewCustomerData] = useState({ name: '', phone: '', address: '' });

  // --- METAL RATES STATE ---
  const [dailyGoldRate, setDailyGoldRate] = useState(0);
  const [allMetalRates, setAllMetalRates] = useState<Record<string, number>>({
    gold: 0,
    gold_916: 0,
    gold_750: 0,
    silver_92: 0,
    silver_70: 0,
    selam_silver: 0,
    nose_pin: 0,
  });

  const getDefaultPurity = (metalType: string) => {
    if (metalType === 'other') return '';
    if (metalType === 'gold_750') return '18K 750';
    if (metalType === 'silver_92') return '92.5 Silver';
    if (metalType === 'silver_70') return '70 Silver';
    if (metalType === 'selam_silver') return 'Fancy Payal';
    return '22K 916';
  };

  // --- PRINT SNAPSHOT & AUTO-REFRESH STATE ---
  const [savedPrintData, setSavedPrintData] = useState<any>(null);
  const [billJustSaved, setBillJustSaved] = useState<boolean>(false);

  // --- BILL ITEM STATE ---
  const [items, setItems] = useState<BillItem[]>([]);
  const [newItem, setNewItem] = useState({
    barcode: '',
    inventory_item_id: '',
    category: '',
    item_name: '',
    huid: '',
    gross_weight: 0,
    grossWeightInput: '',
    net_weight: 0,
    netWeightInput: '',
    weight: 0,
    weightInput: '',
    rate: 0,
    rateInput: '',
    making_charges: 0,
    makingChargesInput: '',
    makingChargesAmount: '',
    makingChargesPercentage: '',
    purity: '22K 916',
    hsn_code: '711319',
    metal_type: 'gold',
  });

  // --- DEDICATED NOSE PIN SECTION STATE (ONLY ITEM NAME, WEIGHT, AND AMT ENTERED BY USER) ---
  const [isNosePinSectionOpen, setIsNosePinSectionOpen] = useState(true);
  const [nosePinItem, setNosePinItem] = useState<{
    item_name: string;
    weightInput: string;
    amountInput: string;
    rateInput?: string;
  }>({
    item_name: 'Plain Nose Pin',
    weightInput: '',
    amountInput: '',
  });

  const [isLoadingItem, setIsLoadingItem] = useState(false);
  const [matchedBarcodeItems, setMatchedBarcodeItems] = useState<any[]>([]);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // --- BILL META STATE ---
  const [billDate, setBillDate] = useState(new Date().toISOString().split('T')[0]);
  const [billNo, setBillNo] = useState('');
  const [voucherNo, setVoucherNo] = useState('');
  const [saleType, setSaleType] = useState<'GST' | 'NON GST'>('GST');
  const [billMode, setBillMode] = useState<'gold' | 'silver' | 'nosepin'>('gold');
  const GST_RATE = 0.03;

  // --- GST CONTROL STATE FROM ADMIN ---
  const [isGstControlEnabled, setIsGstControlEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('admin_gst_control_enabled');
    return saved !== null ? JSON.parse(saved) : true;
  });

  useEffect(() => {
    const syncGstControl = () => {
      const saved = localStorage.getItem('admin_gst_control_enabled');
      const enabled = saved !== null ? JSON.parse(saved) : true;
      setIsGstControlEnabled(enabled);
      if (!enabled) {
        setSaleType('NON GST');
      }
    };
    window.addEventListener('storage', syncGstControl);
    syncGstControl();
    return () => window.removeEventListener('storage', syncGstControl);
  }, []);

  // --- GLOBAL HARDWARE BARCODE SCANNER LISTENER ---
  useEffect(() => {
    let scanBuffer = '';
    let lastKeyTime = Date.now();

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      const currentTime = Date.now();
      const timeDiff = currentTime - lastKeyTime;
      lastKeyTime = currentTime;

      // Scanners send an 'Enter' key at the end of the scanned barcode
      if (e.key === 'Enter') {
        if (scanBuffer.length >= 3) {
          const scannedCode = scanBuffer.trim();
          scanBuffer = '';
          setNewItem(prev => ({ ...prev, barcode: scannedCode }));
          toast({ title: "Scanner Capture", description: `Scanned barcode: ${scannedCode}` });
          e.preventDefault();
        } else {
          scanBuffer = '';
        }
      } else if (e.key.length === 1) {
        // Hardware scanners output keystrokes in rapid succession (< 50ms per key)
        if (timeDiff > 80 && !isInput) {
          scanBuffer = e.key;
        } else {
          scanBuffer += e.key;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // --- OLD GOLD / URD GOLD STATE ---
  const [isOldGoldOpen, setIsOldGoldOpen] = useState(false);
  const [oldGoldExchange, setOldGoldExchange] = useState({
    particulars: '',
    hsn_code: '7113',
    weight: 0,
    weightInput: '',
    purity: '',
    rate: 0,
    rateInput: '',
    amountInput: '',
    total: 0,
  });

  // --- URD SILVER / OLD SILVER STATE ---
  const [isOldSilverOpen, setIsOldSilverOpen] = useState(false);
  const [oldSilverExchange, setOldSilverExchange] = useState({
    particulars: '',
    weight: 0,
    weightInput: '',
    purity: '',
    rate: 0,
    rateInput: '',
    amountInput: '',
    total: 0,
  });

  // --- DISCOUNT STATE ---
  const [discountInput, setDiscountInput] = useState<string>('');

  // --- VALUE ADDED / MC STATE ---
  const [mcValueAdded, setMcValueAdded] = useState({
    weight: 0,
    weightInput: '',
    rate: 0,
    rateInput: '',
    total: 0
  });

  // --- PAYMENT STATE ---
  const [paymentMethods, setPaymentMethods] = useState<PaymentRecord[]>([]);
  const [currentPayment, setCurrentPayment] = useState<{ type: string, amount: string, reference: string }>({
    type: 'cash', amount: '', reference: ''
  });

  // --- TOTALS STATE ---
  const [amountPayableInput, setAmountPayableInput] = useState<string>('');
  const [calculatedTotals, setCalculatedTotals] = useState({
    goldSubtotal: 0,
    silverSubtotal: 0,
    itemsSubtotal: 0,
    baseTaxable: 0,
    gstAmount: 0,
    grandTotal: 0,
    discount: 0
  });

  const isReverseCalculating = useRef(false);

  // --- EFFECTS ---

  // 1. Sync initial rate when rates are loaded or metal_type changes (do NOT depend on rateInput so backspace works cleanly)
  useEffect(() => {
    const currentTypeRate = (newItem.metal_type && newItem.metal_type !== 'other') ? (allMetalRates[newItem.metal_type] || (newItem.metal_type === 'gold' ? dailyGoldRate : 0)) : 0;
    if (currentTypeRate > 0 && !newItem.rateInput) {
      setNewItem(prev => ({
        ...prev,
        rateInput: currentTypeRate.toString(),
        rate: currentTypeRate
      }));
    }

    const currentNosePinRate = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || 0;
    if (currentNosePinRate > 0 && !nosePinItem.rateInput) {
      setNosePinItem(prev => ({
        ...prev,
        rateInput: currentNosePinRate.toString(),
        rate: currentNosePinRate
      }));
    }
  }, [allMetalRates, newItem.metal_type]);

  useEffect(() => {
    const fetchRates = async () => {
      try {
        const { data } = await supabase
          .from('gold_rates')
          .select('*')
          .eq('effective_date', billDate);

        const ratesMap: Record<string, number> = {
          gold: 0, gold_916: 0, gold_750: 0,
          silver_92: 0, silver_70: 0, selam_silver: 0,
          nose_pin: 0
        };

        if (data && data.length > 0) {
          data.forEach(item => {
            ratesMap[item.metal_type] = parseFloat(item.rate_per_gram) || 0;
          });
          setAllMetalRates(ratesMap);
          setDailyGoldRate(ratesMap['gold'] || 0);
        } else {
          setAllMetalRates(ratesMap);
          setDailyGoldRate(0);
        }
      } catch (err) {
        console.error('Error fetching rates:', err);
      }
    };
    fetchRates();
  }, [billDate]);

  useEffect(() => {
    if (!customerSearch.trim()) {
      setCustomerMatches([]);
      setShowCustomerDropdown(false);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const data = await searchCustomers(customerSearch);
        setCustomerMatches(data || []);
        setShowCustomerDropdown(true);
      } catch (err) {
        console.error(err);
      } finally {
        setIsSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [customerSearch]);

  const populateSelectedItem = (item: any) => {
    const mType = item.metal_type || 'gold';
    const applicableRate = allMetalRates[mType] || dailyGoldRate || 0;

    setNewItem(prev => ({
      ...prev,
      inventory_item_id: item.id,
      category: item.category || '',
      item_name: item.category ? `${item.item_name} [${item.category}]` : item.item_name,
      huid: item.huid || '',
      gross_weight: item.gross_weight || item.weight || 0,
      grossWeightInput: (item.gross_weight || item.weight)?.toString() || '',
      net_weight: item.net_weight || item.weight || 0,
      netWeightInput: (item.net_weight || item.weight)?.toString() || '',
      weight: item.net_weight || item.weight || 0,
      weightInput: (item.net_weight || item.weight)?.toString() || '',
      rate: applicableRate,
      rateInput: applicableRate > 0 ? applicableRate.toString() : '',
      making_charges: item.making_charges || 0,
      makingChargesInput: item.making_charges?.toString() || '',
      metal_type: mType,
      purity: item.purity || getDefaultPurity(mType),
      hsn_code: item.hsn_code || '711319'
    }));
    setIsCategoryModalOpen(false);
    toast({ title: "Item Selected", description: `${item.item_name} (${item.category || 'General'})` });
  };

  useEffect(() => {
    const barcode = newItem.barcode.trim();
    if (!barcode) return;

    const timer = setTimeout(async () => {
      setIsLoadingItem(true);
      try {
        const cleanDigits = barcode.replace(/\D/g, '');
        let query = supabase.from('items').select('*');
        if (cleanDigits && cleanDigits.length >= 3) {
          query = query.or(`barcode.eq.${barcode},barcode.eq.AHS${cleanDigits},barcode.eq.${cleanDigits},barcode.ilike.%${cleanDigits}%`);
        } else {
          query = query.eq('barcode', barcode);
        }

        const { data } = await query;

        if (data && data.length > 0) {
          if (data.length === 1) {
            populateSelectedItem(data[0]);
          } else {
            setMatchedBarcodeItems(data);
            setIsCategoryModalOpen(true);
          }
        }
      } catch (err) {
        console.log("Item not found or error", err);
      } finally {
        setIsLoadingItem(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [newItem.barcode]);

  useEffect(() => {
    const directAmt = parseFloat(oldGoldExchange.amountInput);
    if (!isNaN(directAmt) && directAmt > 0) {
      setOldGoldExchange(prev => ({
        ...prev,
        total: directAmt
      }));
    } else {
      const weight = parseFloat(oldGoldExchange.weightInput) || 0;
      const rate = parseFloat(oldGoldExchange.rateInput) || (dailyGoldRate || 0);
      const total = Math.round(weight * rate);

      if (weight > 0 && !oldGoldExchange.rateInput && dailyGoldRate > 0) {
        setOldGoldExchange(prev => ({ ...prev, weight, rate, rateInput: dailyGoldRate.toString(), total }));
      } else {
        setOldGoldExchange(prev => ({ ...prev, weight, rate, total }));
      }
    }
  }, [oldGoldExchange.amountInput, oldGoldExchange.weightInput, oldGoldExchange.rateInput, dailyGoldRate]);

  useEffect(() => {
    const directAmt = parseFloat(oldSilverExchange.amountInput);
    if (!isNaN(directAmt) && directAmt > 0) {
      setOldSilverExchange(prev => ({
        ...prev,
        total: directAmt
      }));
    } else {
      const wt = parseFloat(oldSilverExchange.weightInput) || 0;
      const rt = parseFloat(oldSilverExchange.rateInput) || 0;
      const calcTotal = Math.round(wt * rt);
      setOldSilverExchange(prev => ({
        ...prev,
        weight: wt,
        rate: rt,
        total: calcTotal
      }));
    }
  }, [oldSilverExchange.amountInput, oldSilverExchange.weightInput, oldSilverExchange.rateInput]);

  // --- CALCULATION ---

  useEffect(() => {
    if (isReverseCalculating.current) return;

    const goldItems = items.filter(i => ['gold', 'gold_916', 'gold_750'].includes(i.metal_type || ''));
    const silverItems = items.filter(i => ['silver_92', 'silver_70', 'selam_silver'].includes(i.metal_type || ''));

    const goldSubtotal = goldItems.reduce((sum, item) => sum + item.line_total, 0);
    const silverSubtotal = silverItems.reduce((sum, item) => sum + item.line_total, 0);
    const itemsSubtotal = items.reduce((sum, item) => sum + item.line_total, 0);

    const oldGoldValue = oldGoldExchange.total || 0;
    const oldSilverValue = oldSilverExchange.total || 0;
    const valueAddedMC = mcValueAdded.total || 0;

    const baseTaxableWithoutMc = itemsSubtotal - oldGoldValue - oldSilverValue;
    const preGstTotal = Math.max(0, baseTaxableWithoutMc + valueAddedMC);

    const gstRaw = saleType === 'GST' ? preGstTotal * GST_RATE : 0;
    const gstAmount = roundToWhole(gstRaw);

    const grandTotalBeforeDiscount = saleType === 'GST' ? preGstTotal + gstAmount : preGstTotal;

    // Only apply explicit user discount (never auto-convert unpaid partial payments into a discount)
    const userDiscount = Math.max(0, parseFloat(discountInput) || 0);
    const effectiveDiscount = userDiscount;
    const grandTotal = Math.max(0, grandTotalBeforeDiscount - effectiveDiscount);

    setCalculatedTotals({
      goldSubtotal,
      silverSubtotal,
      itemsSubtotal,
      baseTaxable: preGstTotal,
      gstAmount,
      grandTotal: grandTotalBeforeDiscount,
      discount: effectiveDiscount
    });

    const nextPayableStr = grandTotal > 0 ? grandTotal.toFixed(0) : '';
    if (Math.abs(grandTotal - (parseFloat(amountPayableInput) || 0)) > 0.01 || (grandTotal === 0 && amountPayableInput !== '')) {
      setAmountPayableInput(nextPayableStr);
    }

  }, [items, oldGoldExchange.total, oldSilverExchange.total, mcValueAdded.total, saleType, discountInput]);

  const handleAmountPayableChange = (val: string) => {
    setAmountPayableInput(val);
    const targetAmount = parseFloat(val);

    if (isNaN(targetAmount) || targetAmount < 0) return;

    isReverseCalculating.current = true;

    const itemsSubtotal = items.reduce((sum, item) => sum + item.line_total, 0);
    const oldGoldValue = oldGoldExchange.total || 0;
    const oldSilverValue = oldSilverExchange.total || 0;
    const baseTaxableWithoutMc = Math.max(0, itemsSubtotal - oldGoldValue - oldSilverValue);
    const baseGstWithoutMc = saleType === 'GST' ? roundToWhole(baseTaxableWithoutMc * GST_RATE) : 0;
    const baseGrandTotalWithoutMc = baseTaxableWithoutMc + baseGstWithoutMc;

    let targetTaxable = saleType === 'GST' ? targetAmount / (1 + GST_RATE) : targetAmount;
    const requiredMcTotal = targetTaxable - baseTaxableWithoutMc;

    let newMcState = { ...mcValueAdded, total: 0 };
    let effectiveDiscount = 0;

    if (targetAmount < baseGrandTotalWithoutMc) {
      // User entered an amount less than base total -> automatically compute discount
      effectiveDiscount = roundToWhole(baseGrandTotalWithoutMc - targetAmount);
      setDiscountInput(effectiveDiscount > 0 ? effectiveDiscount.toString() : '');
      newMcState.total = 0;
    } else if (requiredMcTotal > 0) {
      setDiscountInput('');
      newMcState.total = roundToWhole(requiredMcTotal);
      const currentWeight = parseFloat(mcValueAdded.weightInput) || 0;
      const currentRate = parseFloat(mcValueAdded.rateInput) || 0;

      if (currentWeight > 0) {
        const derivedRate = requiredMcTotal / currentWeight;
        newMcState.rate = derivedRate;
        newMcState.rateInput = derivedRate.toFixed(2);
      } else if (currentRate > 0) {
        const derivedWeight = requiredMcTotal / currentRate;
        newMcState.weight = derivedWeight;
        newMcState.weightInput = derivedWeight.toFixed(3);
      }
    } else {
      setDiscountInput('');
    }

    setMcValueAdded(newMcState);

    const preGstTotal = baseTaxableWithoutMc + newMcState.total;
    const gstRaw = saleType === 'GST' ? preGstTotal * GST_RATE : 0;
    const gstAmount = roundToWhole(gstRaw);

    setCalculatedTotals(prev => ({
      ...prev,
      baseTaxable: preGstTotal,
      gstAmount,
      grandTotal: preGstTotal + gstAmount,
      discount: effectiveDiscount
    }));

    setTimeout(() => {
      isReverseCalculating.current = false;
    }, 100);
  };

  // --- ACTIONS ---

  const handleSelectCustomer = (cust: Customer) => {
    setCustomer(cust);
    setCustomerSearch('');
    setShowCustomerDropdown(false);
  };

  const handleAddNewCustomer = async () => {
    if (!newCustomerData.name?.trim()) {
      toast({ title: "Validation Error", description: "Customer name is required", variant: 'destructive' });
      return;
    }
    try {
      const data = await createCustomer({
        name: newCustomerData.name.trim(),
        phone: newCustomerData.phone?.trim() || null,
        address: newCustomerData.address?.trim() || null
      });
      if (data) {
        setCustomer(data as Customer);
        setShowAddCustomerForm(false);
        setNewCustomerData({ name: '', phone: '', address: '' });
        toast({ title: "Customer Added", description: data.name });
      }
    } catch (err) {
      toast({ title: "Error", description: "Failed to add customer", variant: 'destructive' });
    }
  };

  const handleRateUpdate = async (metalKey: string, value: string) => {
    // 1. Update UI
    const numValue = parseFloat(value);
    const rate = isNaN(numValue) ? 0 : numValue;

    setAllMetalRates(prev => ({ ...prev, [metalKey]: rate }));
    if (metalKey === 'gold') setDailyGoldRate(rate);

    // Auto-sync rate into active item form if metalKey matches currently selected metal_type
    if (metalKey === newItem.metal_type) {
      setNewItem(prev => ({
        ...prev,
        rateInput: value,
        rate: rate
      }));
    }
    if (metalKey === 'nose_pin') {
      setNosePinItem(prev => ({
        ...prev,
        rateInput: value,
        rate: rate
      }));
    }

    // 2. Persist to DB
    if (!isNaN(numValue) && numValue > 0) {
      const { error } = await supabase
        .from('gold_rates')
        .upsert({
          effective_date: billDate,
          metal_type: metalKey,
          rate_per_gram: rate
        }, {
          onConflict: 'effective_date, metal_type'
        });

      if (error) {
        console.error("Failed to save rate:", error);
      }
    }
  };

  const handleAddItem = () => {
    const grossWeight = parseFloat(newItem.grossWeightInput) || 0;
    const netWeight = parseFloat(newItem.netWeightInput) || 0;
    if (!newItem.item_name || netWeight <= 0) {
      toast({ title: "Invalid Item", description: "Name and Net Weight are required", variant: 'destructive' });
      return;
    }
    const customRate = parseFloat(newItem.rateInput) || 0;
    const currentMetalRate = (newItem.metal_type && newItem.metal_type !== 'other') ? (allMetalRates[newItem.metal_type] || 0) : 0;
    const defaultRate = newItem.metal_type === 'other'
      ? 0
      : (currentMetalRate > 0 ? currentMetalRate : (newItem.metal_type.includes('gold') ? (allMetalRates['gold'] || dailyGoldRate) : 0));
    const finalRate = customRate > 0 ? customRate : (defaultRate > 0 ? defaultRate : newItem.rate);

    if (finalRate <= 0) {
      toast({ title: "Rate Missing", description: "Please enter a rate", variant: 'destructive' });
      return;
    }

    let making = 0;
    let mcType = 'amt';
    let mcInput = '';
    if (newItem.makingChargesAmount) {
      making = parseFloat(newItem.makingChargesAmount) || 0;
      mcType = 'amt';
      mcInput = newItem.makingChargesAmount;
    } else if (newItem.makingChargesPercentage) {
      making = (netWeight * finalRate) * (parseFloat(newItem.makingChargesPercentage) / 100);
      mcType = 'pct';
      mcInput = newItem.makingChargesPercentage;
    } else if (newItem.makingChargesInput) {
      if (newItem.makingChargesInput.includes('%')) {
        making = (netWeight * finalRate) * (parseFloat(newItem.makingChargesInput.replace('%', '')) / 100);
        mcType = 'pct';
        mcInput = newItem.makingChargesInput.replace('%', '');
      } else {
        making = parseFloat(newItem.makingChargesInput) || 0;
        mcType = 'amt';
        mcInput = newItem.makingChargesInput;
      }
    }

    const lineTotal = (netWeight * finalRate) + making;
    setItems([...items, {
      id: Date.now().toString(),
      inventory_item_id: newItem.inventory_item_id,
      barcode: newItem.barcode,
      category: newItem.category,
      item_name: newItem.item_name,
      huid: newItem.huid,
      gross_weight: grossWeight,
      net_weight: netWeight,
      weight: netWeight, // Sync weight with net_weight
      rate: finalRate,
      making_charges: making,
      making_charges_type: mcType,
      making_charges_input: mcInput,
      gst_rate: 0, line_total: lineTotal,
      metal_type: newItem.metal_type,
      hsn_code: newItem.hsn_code,
      purity: newItem.purity || (newItem.metal_type === 'other' ? 'Custom' : getDefaultPurity(newItem.metal_type))
    }]);

    const nextMetalType = newItem.metal_type || 'gold';
    const nextRate = nextMetalType !== 'other' ? (allMetalRates[nextMetalType] || (nextMetalType === 'gold' ? dailyGoldRate : 0)) : 0;

    setNewItem({
      barcode: '', inventory_item_id: '', category: '', item_name: '', huid: '', gross_weight: 0, grossWeightInput: '',
      net_weight: 0, netWeightInput: '', weight: 0, weightInput: '',
      rate: nextRate,
      rateInput: nextRate > 0 ? nextRate.toString() : '',
      making_charges: 0, makingChargesInput: '', makingChargesAmount: '',
      makingChargesPercentage: '',
      purity: nextMetalType === 'other' ? '' : getDefaultPurity(nextMetalType),
      hsn_code: '711319',
      metal_type: nextMetalType
    });
  };

  const handleAddNosePinItem = () => {
    const weight = parseFloat(nosePinItem.weightInput) || 0;
    const directAmt = parseFloat(nosePinItem.amountInput);
    const fallbackRate = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0;

    let lineTotal = 0;
    let finalRate = fallbackRate;

    if (!isNaN(directAmt) && directAmt > 0) {
      lineTotal = directAmt;
      finalRate = weight > 0 ? Math.round(directAmt / weight) : fallbackRate;
    } else if (weight > 0 && fallbackRate > 0) {
      lineTotal = Math.round(weight * fallbackRate);
      finalRate = fallbackRate;
    } else {
      toast({
        title: "Validation Error",
        description: "Please enter Amount (Amt) or Weight for the Nose Pin",
        variant: 'destructive'
      });
      return;
    }

    const itemName = nosePinItem.item_name?.trim() || 'Plain Nose Pin';

    setItems(prev => [...prev, {
      id: Date.now().toString(),
      barcode: '',
      category: 'Nose Pin',
      item_name: itemName,
      huid: '',
      gross_weight: weight,
      net_weight: weight,
      weight: weight,
      rate: finalRate,
      making_charges: 0,
      making_charges_type: 'amt',
      making_charges_input: '',
      gst_rate: 0,
      line_total: lineTotal,
      metal_type: 'gold_750',
      hsn_code: '711319',
      purity: '750'
    }]);

    toast({
      title: "Nose Pin Added",
      description: `${itemName} - ₹${lineTotal.toLocaleString()} ${weight > 0 ? `• ${weight.toFixed(3)}g` : ''}`
    });

    setNosePinItem({
      item_name: 'Plain Nose Pin',
      weightInput: '',
      amountInput: ''
    });
  };

  const handleRemoveItem = (id: string) => setItems(items.filter(i => i.id !== id));

  const handleAddPayment = () => {
    const amt = parseFloat(currentPayment.amount);
    if (isNaN(amt) || amt <= 0) {
      toast({ title: "Invalid Amount", description: "Please enter a valid payment amount", variant: 'destructive' });
      return;
    }
    setPaymentMethods([...paymentMethods, {
      id: Date.now().toString(),
      type: currentPayment.type as any,
      amount: currentPayment.amount,
      reference: currentPayment.reference
    }]);
    setCurrentPayment({ ...currentPayment, amount: '', reference: '' });
  };

  const handleRemovePayment = (id: string) => setPaymentMethods(paymentMethods.filter(p => p.id !== id));

  // --- PRINT / PREVIEW LOGIC & AUTO REFRESH ---

  const startFreshBill = async () => {
    resetForm();
    if (onClearEdit) onClearEdit();
    try {
      const nextNo = await generateBillNo();
      setBillNo(nextNo);
      const nextVNo = await generateBillNo();
      setVoucherNo(nextVNo);
      const initialMetalRate = allMetalRates['gold'] || dailyGoldRate || 0;
      setNewItem({
        barcode: '', inventory_item_id: '', category: '', item_name: '', huid: '', gross_weight: 0, grossWeightInput: '',
        net_weight: 0, netWeightInput: '', weight: 0, weightInput: '',
        rate: initialMetalRate,
        rateInput: initialMetalRate > 0 ? initialMetalRate.toString() : '',
        making_charges: 0, makingChargesInput: '', makingChargesAmount: '',
        makingChargesPercentage: '',
        purity: '22K 916',
        hsn_code: '711319',
        metal_type: 'gold'
      });
      setBillJustSaved(false);
      setSavedPrintData(null);
      toast({ title: "New Bill Ready", description: `Refreshed automatically. Next Bill No: ${nextNo}` });
    } catch (err) {
      console.error("Error generating bill number for new bill:", err);
    }
  };

  useEffect(() => {
    const handleAfterPrint = () => {
      if (billJustSaved) {
        startFreshBill();
      }
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, [billJustSaved, allMetalRates, dailyGoldRate]);

  const handleOpenPreview = (type: 'invoice' | 'exchange' | 'silver' | 'nosepin') => {
    setActivePrintView(type);
    setShowPreviewModal(true);
  };

  const handleActualPrint = () => {
    setShowPreviewModal(false);
    setTimeout(() => {
      window.print();
      if (billJustSaved) {
        startFreshBill();
      }
    }, 150);
  };

  const handleClosePreview = () => {
    setShowPreviewModal(false);
    if (billJustSaved) {
      startFreshBill();
    }
  };

  const handleSaveBill = async () => {
    if (!customer || items.length === 0 || !staffId) {
      toast({
        title: "Error",
        description: !staffId ? "Session expired. Please re-login." : "Please check items and customer details.",
        variant: 'destructive'
      });
      return;
    }
    setLoading(true);
    try {
      const netGrandTotal = Math.max(0, calculatedTotals.grandTotal - (calculatedTotals.discount || 0));
      const customBillNo = billNo.trim();
      const finalBillNo = customBillNo || await generateBillNo();

      if (customBillNo) {
        let checkQuery = supabase.from('bills').select('id').eq('bill_no', customBillNo);
        if (billId) {
          checkQuery = checkQuery.neq('id', billId);
        }
        const { data: existingBill } = await checkQuery.maybeSingle();
        if (existingBill) {
          toast({
            title: "Duplicate Bill Number",
            description: `Bill number "${customBillNo}" already exists. Please choose a different bill number.`,
            variant: 'destructive'
          });
          setLoading(false);
          return;
        }
      }

      if (!billNo.trim()) {
        setBillNo(finalBillNo);
      }

      const billData = {
        bill_no: finalBillNo,
        bill_date: billDate,
        customer_id: customer.id,
        staff_id: staffId,
        sale_type: saleType === 'NON GST' ? 'nongst' : 'gst',
        subtotal: calculatedTotals.itemsSubtotal,
        gst_amount: calculatedTotals.gstAmount,
        grand_total: netGrandTotal,
        discount: calculatedTotals.discount || 0,
        payment_method: JSON.stringify(paymentMethods),
        bill_status: 'final'
      };

      let savedBill;
      if (billId) {
        savedBill = await updateBill(parseInt(billId), billData);
        // Delete old items before re-inserting
        await supabase.from('bill_items').delete().eq('bill_id', billId);
      } else {
        savedBill = await createBill(billData);
        if (savedBill?.bill_no) setBillNo(savedBill.bill_no);
      }

      const billItems = items.map((item, idx) => ({
        bill_id: savedBill.id,
        inventory_item_id: (item.inventory_item_id && !isNaN(Number(item.inventory_item_id))) ? Number(item.inventory_item_id) : null,
        category: item.category || null,
        barcode: item.barcode || null,
        item_name: item.item_name,
        huid: item.huid || null,
        gross_weight: item.gross_weight,
        net_weight: item.net_weight,
        weight: item.weight, rate: item.rate, making_charges: item.making_charges,
        line_total: item.line_total, sl_no: idx + 1, metal_type: item.metal_type,
        purity: item.purity || null
      }));

      if (mcValueAdded.total > 0) {
        billItems.push({
          bill_id: savedBill.id,
          inventory_item_id: null,
          category: 'Service',
          barcode: '',
          item_name: 'Value Added / MC',
          huid: '',
          gross_weight: parseFloat(mcValueAdded.weightInput) || 0,
          net_weight: parseFloat(mcValueAdded.weightInput) || 0,
          weight: parseFloat(mcValueAdded.weightInput) || 0,
          rate: parseFloat(mcValueAdded.rateInput) || 0,
          making_charges: 0,
          line_total: mcValueAdded.total,
          sl_no: billItems.length + 1,
          metal_type: 'service'
        });
      }
      await createBillItems(savedBill.id, billItems);
      await deductInventoryStock(billItems);

      // Snapshot current bill for printing/previewing
      setSavedPrintData({
        billNo: finalBillNo,
        billDate,
        saleType,
        customer,
        items: [...items],
        allMetalRates: { ...allMetalRates },
        totals: { ...calculatedTotals },
        mcValueAdded: { ...mcValueAdded },
        paymentMethods: [...paymentMethods],
        discount: calculatedTotals.discount,
        oldGold: {
          weight: parseFloat(oldGoldExchange.weightInput) || 0,
          rate: parseFloat(oldGoldExchange.rateInput) || 0,
          total: oldGoldExchange.total,
          purity: oldGoldExchange.purity,
          description: oldGoldExchange.particulars
        },
        oldSilver: {
          weight: parseFloat(oldSilverExchange.weightInput) || 0,
          rate: parseFloat(oldSilverExchange.rateInput) || 0,
          total: oldSilverExchange.total,
          purity: oldSilverExchange.purity,
          description: oldSilverExchange.particulars
        },
        exchangeValuePct,
        returnValuePct,
        voucherNo
      });
      setBillJustSaved(true);

      toast({ title: "Success", description: billId ? "Bill updated successfully!" : "Bill saved successfully!" });
      handleOpenPreview(billMode === 'silver' ? 'silver' : billMode === 'nosepin' ? 'nosepin' : 'invoice');
    } catch (err: any) {
      toast({ title: "Error Saving", description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const totalPaid = paymentMethods.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
  const finalPayable = Math.max(0, calculatedTotals.grandTotal - (calculatedTotals.discount || 0));
  const balanceDue = finalPayable - totalPaid;

  const activePrintData = savedPrintData || {
    billNo,
    billDate,
    saleType,
    customer,
    items,
    allMetalRates,
    totals: calculatedTotals,
    mcValueAdded,
    paymentMethods,
    discount: calculatedTotals.discount,
    oldGold: {
      weight: parseFloat(oldGoldExchange.weightInput) || 0,
      rate: parseFloat(oldGoldExchange.rateInput) || 0,
      total: oldGoldExchange.total,
      purity: oldGoldExchange.purity,
      description: oldGoldExchange.particulars
    },
    oldSilver: {
      weight: parseFloat(oldSilverExchange.weightInput) || 0,
      rate: parseFloat(oldSilverExchange.rateInput) || 0,
      total: oldSilverExchange.total,
      purity: oldSilverExchange.purity,
      description: oldSilverExchange.particulars
    },
    exchangeValuePct,
    returnValuePct,
    voucherNo
  };

  return (
    <div className="flex h-full bg-app-bg relative">

      {/* 1. PRINT COMPONENTS (STRICTLY FOR PRINTER) */}
      <div className="print-block">
        {activePrintView === 'invoice' && (
          <InvoicePrint
            billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
            customer={activePrintData.customer} items={activePrintData.items} allMetalRates={activePrintData.allMetalRates}
            totals={activePrintData.totals} mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
            discount={activePrintData.discount}
            oldGold={activePrintData.oldGold}
            oldSilver={activePrintData.oldSilver}
          />
        )}
        {activePrintView === 'silver' && (
          <SilverBillPrint
            billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
            customer={activePrintData.customer} items={activePrintData.items} totals={activePrintData.totals}
            mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
            discount={activePrintData.discount}
            exchangeValuePct={activePrintData.exchangeValuePct} returnValuePct={activePrintData.returnValuePct}
            oldGold={activePrintData.oldGold}
            oldSilver={activePrintData.oldSilver}
          />
        )}
        {activePrintView === 'nosepin' && (
          <NosePinBillPrint
            billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
            customer={activePrintData.customer} items={activePrintData.items} totals={activePrintData.totals}
            mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
            discount={activePrintData.discount}
            exchangeValuePct={activePrintData.exchangeValuePct} returnValuePct={activePrintData.returnValuePct}
            oldGold={activePrintData.oldGold}
            oldSilver={activePrintData.oldSilver}
          />
        )}
        {activePrintView === 'exchange' && (
          <ExchangePrint
            voucherNo={activePrintData.voucherNo} date={activePrintData.billDate} customer={activePrintData.customer}
            exchangeData={{
              particulars: activePrintData.oldGold.description, weight: activePrintData.oldGold.weight,
              rate: activePrintData.oldGold.rate, purity: activePrintData.oldGold.purity,
              hsn_code: '7113', total: activePrintData.oldGold.total
            }}
          />
        )}
      </div>

      {/* 2. ON-SCREEN PREVIEW MODAL */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-[100] bg-charcoal-900/80 backdrop-blur-md flex items-center justify-center p-8 print:hidden">
          <div className="bg-gray-100 w-full max-w-[1000px] h-full rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-white/20">
            <div className="bg-charcoal-900 px-8 py-4 flex justify-between items-center text-white shrink-0 shadow-lg">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-gold-500 text-charcoal-900 flex items-center justify-center font-bold">
                  <Eye size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-base tracking-wide uppercase">Print Format Preview</h3>
                  <div className="flex gap-2 mt-1">
                    <button
                      onClick={() => setActivePrintView('invoice')}
                      className={`px-3 py-1 rounded text-xs font-bold transition-all ${activePrintView === 'invoice' ? 'bg-gold-500 text-charcoal-900' : 'bg-charcoal-800 text-gray-300 hover:text-white'}`}
                    >
                      {saleType === 'GST' ? 'Tax Invoice' : 'Estimate'}
                    </button>
                    <button
                      onClick={() => setActivePrintView('silver')}
                      className={`px-3 py-1 rounded text-xs font-bold transition-all ${activePrintView === 'silver' ? 'bg-gold-500 text-charcoal-900' : 'bg-charcoal-800 text-gray-300 hover:text-white'}`}
                    >
                      {saleType === 'GST' ? 'Silver Tax Invoice' : 'Silver Estimate'}
                    </button>
                    <button
                      onClick={() => setActivePrintView('nosepin')}
                      className={`px-3 py-1 rounded text-xs font-bold transition-all ${activePrintView === 'nosepin' ? 'bg-gold-500 text-charcoal-900' : 'bg-charcoal-800 text-gray-300 hover:text-white'}`}
                    >
                      {saleType === 'GST' ? 'Nose Pin Tax Invoice' : 'Nose Pin Estimate'}
                    </button>
                    <button
                      onClick={() => setActivePrintView('exchange')}
                      className={`px-3 py-1 rounded text-xs font-bold transition-all ${activePrintView === 'exchange' ? 'bg-gold-500 text-charcoal-900' : 'bg-charcoal-800 text-gray-300 hover:text-white'}`}
                    >
                      Exchange Voucher
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Button
                  onClick={handleActualPrint}
                  variant="secondary"
                  className="bg-gold-500 text-charcoal-900 border-none hover:bg-gold-600 shadow-xl"
                >
                  <Printer size={18} className="mr-2" /> Send to Printer
                </Button>
                <button onClick={handleClosePreview} className="p-2 text-gray-400 hover:text-white transition-colors bg-white/10 rounded-full">
                  <X size={24} />
                </button>
              </div>
            </div>

            {activePrintView === 'silver' && (
              <div className="bg-white px-8 py-2 border-b border-gray-200 flex items-center gap-6 text-xs font-bold text-charcoal-800">
                <div className="flex items-center gap-2">
                  <label>Exchange Value %:</label>
                  <input
                    type="text"
                    value={exchangeValuePct}
                    onChange={(e) => setExchangeValuePct(e.target.value)}
                    className="w-16 px-2 py-1 border border-gray-300 rounded font-mono text-center"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label>Return Value %:</label>
                  <input
                    type="text"
                    value={returnValuePct}
                    onChange={(e) => setReturnValuePct(e.target.value)}
                    className="w-16 px-2 py-1 border border-gray-300 rounded font-mono text-center"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto bg-gray-200 p-8 custom-scrollbar">
              <div className="scale-90 origin-top">
                {activePrintView === 'invoice' ? (
                  <InvoicePrint
                    isScreenPreview
                    billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
                    customer={activePrintData.customer} items={activePrintData.items} allMetalRates={activePrintData.allMetalRates}
                    totals={activePrintData.totals} mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
                    discount={activePrintData.discount}
                    oldGold={activePrintData.oldGold}
                    oldSilver={activePrintData.oldSilver}
                  />
                ) : activePrintView === 'silver' ? (
                  <SilverBillPrint
                    isScreenPreview
                    billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
                    customer={activePrintData.customer} items={activePrintData.items} totals={activePrintData.totals}
                    mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
                    discount={activePrintData.discount}
                    exchangeValuePct={activePrintData.exchangeValuePct} returnValuePct={activePrintData.returnValuePct}
                    oldGold={activePrintData.oldGold}
                    oldSilver={activePrintData.oldSilver}
                  />
                ) : activePrintView === 'nosepin' ? (
                  <NosePinBillPrint
                    isScreenPreview
                    billNo={activePrintData.billNo} billDate={activePrintData.billDate} saleType={activePrintData.saleType}
                    customer={activePrintData.customer} items={activePrintData.items} totals={activePrintData.totals}
                    mcValueAdded={activePrintData.mcValueAdded} paymentMethods={activePrintData.paymentMethods}
                    discount={activePrintData.discount}
                    exchangeValuePct={activePrintData.exchangeValuePct} returnValuePct={activePrintData.returnValuePct}
                    oldGold={activePrintData.oldGold}
                    oldSilver={activePrintData.oldSilver}
                  />
                ) : (
                  <ExchangePrint
                    isScreenPreview
                    voucherNo={activePrintData.voucherNo} date={activePrintData.billDate} customer={activePrintData.customer}
                    exchangeData={{
                      particulars: activePrintData.oldGold.description, weight: activePrintData.oldGold.weight,
                      rate: activePrintData.oldGold.rate, purity: activePrintData.oldGold.purity,
                      hsn_code: '7113', total: activePrintData.oldGold.total
                    }}
                  />
                )}
              </div>
            </div>
            <div className="p-4 bg-white border-t border-gray-200 text-center">
              <p className="text-[10px] text-gray-400 font-bold uppercase tracking-[0.2em] flex items-center justify-center gap-2">
                <CheckCircle size={12} className="text-green-500" /> Final verification check required before sealing the bill
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 3. MAIN WORKSPACE */}
      <div className="flex-1 p-6 overflow-y-auto pb-32 space-y-6 print:hidden">
        {/* Metal Rates */}
        <div className="bg-white px-5 py-3.5 rounded-xl shadow-sm border border-app-border flex justify-between items-center gap-5 transition-all hover:shadow-luxury">
          <div className="flex items-center gap-2 border-r border-app-border pr-5 shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-gold-500 animate-pulse"></span>
            <span className="text-gold-600 font-bold uppercase text-xs tracking-wider">Live Rates (₹/g)</span>
          </div>
          <div className="flex-1 grid grid-cols-7 gap-3">
            {Object.entries({
              'Gold (Std)': 'gold', 'Gold (22k)': 'gold_916', 'Gold (18k)': 'gold_750',
              'Silver (925)': 'silver_92', 'Silver (70)': 'silver_70', 'Fancy Payal': 'selam_silver',
              'Nose Pin': 'nose_pin'
            }).map(([label, key]) => (
              <div key={key} className="text-center bg-gold-50/40 rounded-lg p-1.5 border border-gold-500/15">
                <label className="block text-[10px] uppercase text-charcoal-700 font-bold mb-1 tracking-wider">{label}</label>
                <input
                  type="number"
                  className="w-full text-center font-mono font-bold text-charcoal-900 bg-white rounded border border-gold-500/20 outline-none focus:border-gold-500 focus:ring-1 focus:ring-gold-500/30 py-1 text-xs shadow-sm transition-all"
                  value={allMetalRates[key] || ''}
                  onChange={(e) => handleRateUpdate(key, e.target.value)}
                  placeholder="Rate"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Billing Format Mode Switcher */}
        <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-gray-500">BILLING FORMAT MODE:</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setBillMode('gold');
                  setActivePrintView('invoice');
                  const gRate = allMetalRates['gold'] || dailyGoldRate || 0;
                  setNewItem(prev => ({
                    ...prev,
                    metal_type: 'gold',
                    rate: gRate,
                    rateInput: gRate > 0 ? gRate.toString() : '',
                    purity: getDefaultPurity('gold')
                  }));
                }}
                className={`px-4 py-2 rounded-lg font-bold text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 ${billMode === 'gold'
                    ? 'bg-gold-500 text-charcoal-950 shadow-md font-extrabold'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
              >
                <Tag size={14} />
                <span>{saleType === 'GST' ? 'GOLD TAX INVOICE' : 'GOLD ESTIMATE'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBillMode('silver');
                  setActivePrintView('silver');
                  const sRate = allMetalRates['silver_92'] || 0;
                  setNewItem(prev => ({
                    ...prev,
                    metal_type: 'silver_92',
                    rate: sRate,
                    rateInput: sRate > 0 ? sRate.toString() : '',
                    purity: getDefaultPurity('silver_92')
                  }));
                }}
                className={`px-4 py-2 rounded-lg font-bold text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 ${billMode === 'silver'
                    ? 'bg-charcoal-900 text-white shadow-md font-extrabold'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
              >
                <Tag size={14} />
                <span>{saleType === 'GST' ? 'SILVER TAX INVOICE' : 'SILVER ESTIMATE'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBillMode('nosepin');
                  setActivePrintView('nosepin');
                  setIsNosePinSectionOpen(true);
                  const npRate = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0;
                  setNosePinItem(prev => ({
                    ...prev,
                    rateInput: npRate > 0 ? npRate.toString() : prev.rateInput,
                    rate: npRate > 0 ? npRate : prev.rate
                  }));
                }}
                className={`px-4 py-2 rounded-lg font-bold text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 ${billMode === 'nosepin'
                    ? 'bg-amber-600 text-white shadow-md font-extrabold'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
              >
                <Sparkles size={14} />
                <span>{saleType === 'GST' ? 'NOSE PIN TAX INVOICE' : 'NOSE PIN ESTIMATE'}</span>
              </button>
            </div>
          </div>

          <span className="text-xs font-bold text-gray-500">
            {billMode === 'silver'
              ? 'Silver Mode Active (GSTIN: 29BPSPK1616Q1Z2)'
              : billMode === 'nosepin'
              ? 'Nose Pin Mode Active (Dedicated Slip Bill)'
              : 'Gold Mode Active'}
          </span>
        </div>

        {/* Info Grid */}
        <div className="grid grid-cols-2 gap-6">
          <Card className="shadow-sm">
            {!showAddCustomerForm ? (
              <div className="flex items-end gap-3 relative">
                <div className="flex-1 relative">
                  <Input
                    label="Search Customer"
                    icon={isSearching ? <div className="animate-spin w-4 h-4 border-2 border-gold-500 rounded-full border-t-transparent" /> : <Search size={16} />}
                    placeholder="Phone or Name..."
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    onFocus={() => setShowCustomerDropdown(true)}
                  />
                  {showCustomerDropdown && customerMatches.length > 0 && (
                    <div className="absolute top-full left-0 w-full bg-white border border-gray-200 shadow-lg rounded-md mt-1 z-50 max-h-48 overflow-auto">
                      {customerMatches.map(cust => (
                        <div key={cust.id} className="p-3 hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-0" onClick={() => handleSelectCustomer(cust)}>
                          <div className="flex justify-between items-center">
                            <p className="font-bold text-sm text-charcoal-900">{cust.name}</p>
                            {cust.customer_code && <span className="text-[10px] bg-charcoal-900 text-gold-500 px-1.5 py-0.5 rounded font-bold">{cust.customer_code}</span>}
                          </div>
                          <p className="text-xs text-gray-500">{cust.phone}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <Button variant="secondary" onClick={() => setShowAddCustomerForm(true)} className="mb-[1px]">+ New</Button>
              </div>
            ) : (
              <div className="space-y-3 p-1">
                <h4 className="text-xs font-bold uppercase text-gold-600">Add New Customer</h4>
                <div className="flex gap-2">
                  <Input placeholder="Name *" value={newCustomerData.name} onChange={e => setNewCustomerData({ ...newCustomerData, name: e.target.value })} />
                  <Input placeholder="Phone (Optional)" value={newCustomerData.phone} onChange={e => setNewCustomerData({ ...newCustomerData, phone: e.target.value })} />
                </div>
                <Input placeholder="Address (Optional)" value={newCustomerData.address} onChange={e => setNewCustomerData({ ...newCustomerData, address: e.target.value })} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={handleAddNewCustomer}>Save</Button>
                  <Button size="sm" variant="ghost" onClick={() => setShowAddCustomerForm(false)}>Cancel</Button>
                </div>
              </div>
            )}
            {customer && !showAddCustomerForm && (
              <div className="mt-3 p-3 bg-gold-100/50 rounded border border-gold-500/20 flex justify-between items-center">
                <div>
                  <p className="font-bold text-charcoal-900">{customer.name}</p>
                  <p className="text-xs text-gray-600 font-mono">{customer.phone || customer.address || 'Walk-in / No phone'}</p>
                </div>
                <button onClick={() => setCustomer(null)} className="text-xs text-red-500 hover:underline">Change</button>
              </div>
            )}
          </Card>
          <Card className="shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-charcoal-800 uppercase tracking-wide">
                    Bill No.
                  </label>
                  {!billId && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const nextNo = await generateBillNo();
                          setBillNo(nextNo);
                          toast({ title: "Bill No. Refreshed", description: nextNo });
                        } catch (err) {
                          console.error("Failed to generate bill no:", err);
                        }
                      }}
                      title="Generate next sequential bill number"
                      className="text-[10px] text-gold-700 hover:text-gold-900 flex items-center gap-1 font-semibold hover:underline"
                    >
                      <RefreshCw size={10} /> Auto
                    </button>
                  )}
                </div>
                <Input
                  value={billNo}
                  isMonospaced
                  placeholder="e.g. AHS-0001"
                  onChange={(e) => setBillNo(e.target.value)}
                />
              </div>
              <div>
                <Input
                  type="date"
                  label="Bill Date"
                  value={billDate}
                  isMonospaced
                  onChange={(e) => setBillDate(e.target.value)}
                />
              </div>
              <div>
                <Select
                  label="Sale Type"
                  value={saleType}
                  disabled={!isGstControlEnabled}
                  onChange={(e) => setSaleType(e.target.value as any)}
                  options={
                    isGstControlEnabled
                      ? [{ value: 'GST', label: 'GST (3%)' }, { value: 'NON GST', label: 'Non-GST (0%)' }]
                      : [{ value: 'NON GST', label: 'Non-GST ' }]
                  }
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Dedicated Nose Pin Section */}
        <div className={`rounded-xl border transition-all duration-200 overflow-hidden ${isNosePinSectionOpen ? 'border-amber-300 ring-1 ring-amber-200 bg-white' : 'border-gray-300 bg-white'}`}>
          <div
            onClick={() => setIsNosePinSectionOpen(!isNosePinSectionOpen)}
            className={`flex items-center justify-between p-4 cursor-pointer select-none ${isNosePinSectionOpen ? 'bg-gradient-to-r from-amber-50 to-orange-50/50 border-b border-amber-200' : 'bg-white hover:bg-gray-50'}`}
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-amber-500 text-white flex items-center justify-center font-bold shadow-sm">
                <Sparkles size={16} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-extrabold uppercase tracking-wide text-sm text-charcoal-900">Nose Pin Section</h3>
                  <span className="px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-bold rounded-full border border-amber-300 uppercase">Dedicated Section</span>
                </div>
                <p className="text-[11px] text-gray-500 font-medium">Distinct Item Name, Metal Type, Purity & Daily Rate for Nose Pins</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right hidden sm:block">
                <span className="text-[10px] uppercase font-bold text-gray-400 block">Nose Pin Rate</span>
                <span className="text-xs font-mono font-bold text-amber-800">
                  ₹{(allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0).toLocaleString()}/g
                </span>
              </div>
              {isNosePinSectionOpen ? <ChevronUp size={20} className="text-amber-700" /> : <ChevronDown size={20} className="text-gray-500" />}
            </div>
          </div>

          {isNosePinSectionOpen && (
            <div className="p-5 space-y-4">
              {/* Quick Fill Chips for Item Name */}
              <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-amber-100">
                <span className="text-[11px] font-bold text-charcoal-600 uppercase">Quick Item:</span>
                {['Plain Nose Pin', 'Stone Nose Pin', 'Diamond Nose Pin', 'Screw Nose Pin', 'Pressing Nose Pin', 'Mukku Pudaka'].map(name => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setNosePinItem(prev => ({ ...prev, item_name: name }))}
                    className={`px-2.5 py-0.5 text-[11px] font-bold rounded border transition-all cursor-pointer ${
                      nosePinItem.item_name === name
                        ? 'bg-amber-500 text-charcoal-950 border-amber-600 shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-amber-50'
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>

              {/* ONLY 3 USER-ENTERED FIELDS: ITEM NAME, WEIGHT, AND AMT */}
              <div className="grid grid-cols-12 gap-3 items-end">
                {/* 1. Item Name - Entered by user */}
                <div className="col-span-12 sm:col-span-5">
                  <Input
                    label="Item Name"
                    placeholder="Enter item name..."
                    value={nosePinItem.item_name}
                    onChange={e => setNosePinItem({ ...nosePinItem, item_name: e.target.value })}
                  />
                </div>

                {/* 2. Weight (g) - Entered by user */}
                <div className="col-span-6 sm:col-span-2">
                  <Input
                    label="Weight (g)"
                    type="number"
                    isMonospaced
                    placeholder="0.000"
                    value={nosePinItem.weightInput}
                    onChange={e => setNosePinItem({ ...nosePinItem, weightInput: e.target.value })}
                  />
                </div>

                {/* 3. Amt (₹) - Entered by user */}
                <div className="col-span-6 sm:col-span-3">
                  <Input
                    label="Amt (₹)"
                    type="number"
                    isMonospaced
                    placeholder="Enter amount"
                    value={nosePinItem.amountInput}
                    onChange={e => setNosePinItem({ ...nosePinItem, amountInput: e.target.value })}
                  />
                </div>

                {/* 4. Add Button */}
                <div className="col-span-12 sm:col-span-2 flex items-end">
                  <Button
                    type="button"
                    onClick={handleAddNosePinItem}
                    className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs uppercase tracking-wider py-2.5 shadow-sm flex items-center justify-center gap-1.5"
                  >
                    <Plus size={16} />
                    <span>Add to Bill</span>
                  </Button>
                </div>

                {/* Computed Preview Hint */}
                <div className="col-span-12 flex justify-between items-center text-xs text-gray-500 pt-1 border-t border-amber-100">
                  <span>
                    Item: <strong>{nosePinItem.item_name || 'Plain Nose Pin'}</strong>
                    {nosePinItem.weightInput ? ` • Weight: ${parseFloat(nosePinItem.weightInput).toFixed(3)}g` : ''}
                  </span>
                  <span className="font-bold text-amber-800 font-mono text-sm">
                    {(() => {
                      const direct = parseFloat(nosePinItem.amountInput);
                      if (!isNaN(direct) && direct > 0) return `Total: ₹${direct.toLocaleString()}`;
                      const wt = parseFloat(nosePinItem.weightInput) || 0;
                      const rt = allMetalRates['nose_pin'] || allMetalRates['gold_750'] || dailyGoldRate || 0;
                      if (wt > 0 && rt > 0) return `Est: ₹${Math.round(wt * rt).toLocaleString()}`;
                      return 'Enter Amt';
                    })()}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Add Items */}
        <Card title="Add New Item">
          <div className="grid grid-cols-12 gap-3 items-end mb-6">
            <div className="col-span-2"><Input label="Barcode" icon={isLoadingItem ? <div className="animate-spin w-3 h-3 border border-gray-400 rounded-full" /> : <ScanLine size={16} />} isMonospaced value={newItem.barcode} onChange={(e) => setNewItem({ ...newItem, barcode: e.target.value })} /></div>
            <div className="col-span-2"><Input label="Item Name" value={newItem.item_name} onChange={(e) => setNewItem({ ...newItem, item_name: e.target.value })} /></div>
            <div className="col-span-1"><Input label="HUID" isMonospaced value={newItem.huid} onChange={(e) => setNewItem({ ...newItem, huid: e.target.value })} /></div>
            <div className="col-span-1"><Input label="Gross Wt" type="number" isMonospaced value={newItem.grossWeightInput} onChange={(e) => setNewItem({ ...newItem, grossWeightInput: e.target.value })} /></div>
            <div className="col-span-1"><Input label="Net Wt" type="number" isMonospaced value={newItem.netWeightInput} onChange={(e) => setNewItem({ ...newItem, netWeightInput: e.target.value })} /></div>
            <div className="col-span-1">
              <Select
                label="Metal Type"
                value={newItem.metal_type}
                options={[
                  { value: 'gold', label: 'Gold (Std)' },
                  { value: 'gold_916', label: 'Gold (22k)' },
                  { value: 'gold_750', label: 'Gold (18k)' },
                  { value: 'silver_92', label: 'Silver (92.5)' },
                  { value: 'silver_70', label: 'Silver (70)' },
                  { value: 'selam_silver', label: 'Fancy Payal' },
                  { value: 'other', label: 'Other' },
                ]}
                onChange={e => {
                  const val = e.target.value;
                  const isOther = val === 'other';
                  const chosenRate = isOther ? 0 : (allMetalRates[val] || (val === 'gold' ? dailyGoldRate : 0));
                  setNewItem({
                    ...newItem,
                    metal_type: val,
                    purity: isOther ? '' : getDefaultPurity(val),
                    rate: chosenRate,
                    rateInput: chosenRate > 0 ? chosenRate.toString() : ''
                  });
                }}
              />
            </div>
            <div className="col-span-1">
              {newItem.metal_type === 'other' ? (
                <Input
                  label="Purity"
                  placeholder="Type purity..."
                  value={newItem.purity}
                  onChange={e => setNewItem({ ...newItem, purity: e.target.value })}
                />
              ) : (
                <Select
                  label="Purity"
                  value={newItem.purity}
                  options={[
                    { value: '22K 916', label: '22K 916' },
                    { value: '18K 750', label: '18K 750' },
                    { value: '24K 999', label: '24K 999' },
                    { value: '92.5 Silver', label: '92.5 Silver' },
                    { value: '70 Silver', label: '70 Silver' },
                    { value: 'Fancy Payal', label: 'Fancy Payal' },
                  ]}
                  onChange={e => setNewItem({ ...newItem, purity: e.target.value })}
                />
              )}
            </div>
            <div className="col-span-1">
              <Input
                label="Rate/Gm"
                type="number"
                isMonospaced
                placeholder={((allMetalRates[newItem.metal_type] || (newItem.metal_type === 'gold' ? dailyGoldRate : 0)) || '').toString()}
                value={newItem.rateInput}
                onChange={(e) => setNewItem({ ...newItem, rateInput: e.target.value })}
              />
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-bold text-charcoal-700 mb-1.5 uppercase">MC</label>
              <div className="flex gap-1">
                <input type="number" placeholder="Amt" className="w-1/2 bg-white border border-gray-300 rounded focus:border-gold-500 outline-none p-2 text-sm" value={newItem.makingChargesAmount} onChange={e => setNewItem({ ...newItem, makingChargesAmount: e.target.value, makingChargesPercentage: '' })} />
                <input type="number" placeholder="%" className="w-1/2 bg-white border border-gray-300 rounded focus:border-gold-500 outline-none p-2 text-sm" value={newItem.makingChargesPercentage} onChange={e => setNewItem({ ...newItem, makingChargesPercentage: e.target.value, makingChargesAmount: '' })} />
              </div>
            </div>
            <div className="col-span-1 flex justify-end"><Button onClick={handleAddItem} className="!px-3 bg-charcoal-900 text-white hover:bg-black"><Plus size={20} /></Button></div>
          </div>
          <div className="border border-gray-200 rounded-md overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-charcoal-900 text-white font-bold uppercase text-xs">
                <tr>
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4">HUID</th>
                  <th className="py-3 px-4">Purity</th>
                  <th className="py-3 px-4 text-right">Gross Wt</th>
                  <th className="py-3 px-4 text-right">Net Wt</th>
                  <th className="py-3 px-4 text-right">Rate</th>
                  <th className="py-3 px-4 text-right">Making</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-50 transition-colors text-charcoal-900 font-medium">
                    <td className="py-3 px-4">{item.item_name}</td>
                    <td className="py-3 px-4 font-mono text-xs">{item.huid || '-'}</td>
                    <td className="py-3 px-4 font-mono text-xs"><span className="bg-gray-100 text-charcoal-900 px-1.5 py-0.5 rounded font-bold">{item.purity || 'Standard'}</span></td>
                    <td className="py-3 px-4 text-right font-mono text-gray-400">{item.gross_weight?.toFixed(3) || '0.000'}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">{item.net_weight?.toFixed(3) || '0.000'}</td>
                    <td className="py-3 px-4 text-right font-mono">{item.rate.toLocaleString()}</td>
                    <td className="py-3 px-4 text-right font-mono text-gray-600">{item.making_charges.toLocaleString()}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold">{item.line_total.toLocaleString()}</td>
                    <td className="py-3 px-4 text-center"><button onClick={() => handleRemoveItem(item.id)} className="text-gray-400 hover:text-red-600 p-1"><Trash2 size={16} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Old Gold Section */}
        <div className={`rounded-lg border transition-all duration-200 overflow-hidden ${isOldGoldOpen ? 'border-pink-300 ring-1 ring-pink-200' : 'border-gray-300'}`}>
          <div onClick={() => setIsOldGoldOpen(!isOldGoldOpen)} className={`flex items-center justify-between p-4 cursor-pointer ${isOldGoldOpen ? 'bg-pink-50' : 'bg-white hover:bg-gray-50'}`}>
            <div className="flex items-center gap-4">
              <h3 className={`font-bold uppercase tracking-wide text-sm ${isOldGoldOpen ? 'text-pink-700' : 'text-charcoal-700'}`}>URD / Old Gold Exchange (Deduction)</h3>
              {oldGoldExchange.total > 0 && (
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 bg-pink-700 text-white text-[10px] font-bold uppercase rounded-full shadow-sm">
                    - ₹ {oldGoldExchange.total.toLocaleString()}
                  </span>
                  <button onClick={(e) => { e.stopPropagation(); handleOpenPreview('exchange'); }} className="flex items-center gap-1.5 px-3 py-1 bg-pink-600 text-white text-[10px] font-bold uppercase rounded-full shadow-sm hover:bg-pink-700 transition-colors">
                    <Eye size={12} /> Preview Exchange
                  </button>
                </div>
              )}
            </div>
            {isOldGoldOpen ? <ChevronUp size={20} className="text-pink-600" /> : <ChevronDown size={20} className="text-gray-500" />}
          </div>
          {isOldGoldOpen && (
            <div className="p-5 bg-white border-t border-pink-100 grid grid-cols-12 gap-4">
              <div className="col-span-4">
                <Input
                  label="Particulars (Optional)"
                  placeholder="e.g. Old Chain / Scrap Gold"
                  value={oldGoldExchange.particulars}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, particulars: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Wt (g) (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="0.000"
                  value={oldGoldExchange.weightInput}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, weightInput: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Purity % (Optional)"
                  placeholder="e.g. 91.6%"
                  value={oldGoldExchange.purity}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, purity: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Rate (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Rate/g"
                  value={oldGoldExchange.rateInput}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, rateInput: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Amount (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Enter direct ₹"
                  value={oldGoldExchange.amountInput}
                  onChange={e => setOldGoldExchange({ ...oldGoldExchange, amountInput: e.target.value })}
                />
              </div>
              <div className="col-span-12 flex justify-between items-center mt-2 pt-2 border-t border-pink-100">
                <span className="text-xs text-gray-500 italic">* All fields are optional. You can enter amount directly without weight/rate.</span>
                <div className="bg-pink-50 px-4 py-2 rounded text-pink-700 font-bold border border-pink-200">
                  Old Gold Value: - {formatCurrency(oldGoldExchange.total)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* URD Silver Section */}
        <div className={`rounded-lg border transition-all duration-200 overflow-hidden ${isOldSilverOpen ? 'border-slate-400 ring-1 ring-slate-300' : 'border-gray-300'}`}>
          <div onClick={() => setIsOldSilverOpen(!isOldSilverOpen)} className={`flex items-center justify-between p-4 cursor-pointer ${isOldSilverOpen ? 'bg-slate-100' : 'bg-white hover:bg-gray-50'}`}>
            <div className="flex items-center gap-4">
              <h3 className={`font-bold uppercase tracking-wide text-sm ${isOldSilverOpen ? 'text-slate-800' : 'text-charcoal-700'}`}>URD Silver Exchange (Deduction)</h3>
              {oldSilverExchange.total > 0 && (
                <span className="px-3 py-1 bg-slate-700 text-white text-[10px] font-bold uppercase rounded-full shadow-sm">
                  - ₹ {oldSilverExchange.total.toLocaleString()}
                </span>
              )}
            </div>
            {isOldSilverOpen ? <ChevronUp size={20} className="text-slate-800" /> : <ChevronDown size={20} className="text-gray-500" />}
          </div>
          {isOldSilverOpen && (
            <div className="p-5 bg-white border-t border-slate-200 grid grid-cols-12 gap-4">
              <div className="col-span-4">
                <Input
                  label="Particulars (Optional)"
                  placeholder="e.g. Old Payal / Silver Coins"
                  value={oldSilverExchange.particulars}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, particulars: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Wt (g) (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="0.000"
                  value={oldSilverExchange.weightInput}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, weightInput: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Purity (Optional)"
                  placeholder="e.g. 70%"
                  value={oldSilverExchange.purity}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, purity: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Rate (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Rate/g"
                  value={oldSilverExchange.rateInput}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, rateInput: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label="Amount (Optional)"
                  type="number"
                  isMonospaced
                  placeholder="Enter direct ₹"
                  value={oldSilverExchange.amountInput}
                  onChange={e => setOldSilverExchange({ ...oldSilverExchange, amountInput: e.target.value })}
                />
              </div>
              <div className="col-span-12 flex justify-between items-center mt-2 pt-2 border-t border-slate-100">
                <span className="text-xs text-gray-500 italic">* All fields are optional. You can enter amount directly without weight/rate.</span>
                <div className="bg-slate-100 px-4 py-2 rounded text-slate-800 font-bold border border-slate-300">
                  URD Silver Value: - {formatCurrency(oldSilverExchange.total)}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action Panel */}
      <div className="w-[420px] bg-white border-l border-gray-300 flex flex-col z-40 h-full shadow-lg print:hidden">
        <div className="p-5 border-b border-gray-200 bg-charcoal-900 text-white font-bold uppercase tracking-wider text-sm flex justify-between items-center">
          <span>{billId ? `Editing Bill: ${billNo}` : (billNo ? `Bill: ${billNo}` : 'Summary')}</span>
          {billId && (
            <button
              onClick={onClearEdit}
              className="text-[10px] bg-red-500 hover:bg-red-600 text-white px-2 py-1 rounded transition-colors"
            >
              Cancel Edit
            </button>
          )}
        </div>
        <div className="flex-1 p-6 space-y-6 overflow-y-auto">
          <div className="space-y-3 pb-6 border-b border-gray-200 text-sm">
            <div className="flex justify-between items-center"><span className="text-gray-500 font-medium">Subtotal</span><span className="font-mono font-bold">{formatCurrency(calculatedTotals.itemsSubtotal)}</span></div>
            {oldGoldExchange.total > 0 && <div className="flex justify-between items-center py-2 bg-pink-50 px-2 rounded -mx-2 font-bold text-pink-700"><span>Less: Old Gold</span><span className="font-mono">- {formatCurrency(oldGoldExchange.total)}</span></div>}
            {oldSilverExchange.total > 0 && (
              <div className="flex justify-between items-center py-2 bg-slate-100 px-2 rounded -mx-2 font-bold text-slate-800">
                <span>Less: URD Silver{oldSilverExchange.weightInput ? ` (${oldSilverExchange.weightInput}g)` : ''}</span>
                <span className="font-mono">- {formatCurrency(oldSilverExchange.total)}</span>
              </div>
            )}
            <div className="bg-gold-50/50 border border-gold-100 rounded p-3 my-2">
              <span className="text-[10px] font-bold text-gold-600 uppercase mb-2 block">Value Added (MC)</span>
              <div className="grid grid-cols-3 gap-2">
                <Input placeholder="Wt" isMonospaced className="!py-1 text-xs" value={mcValueAdded.weightInput} onChange={e => setMcValueAdded({ ...mcValueAdded, weightInput: e.target.value, weight: parseFloat(e.target.value) || 0, total: roundToWhole((parseFloat(e.target.value) || 0) * (mcValueAdded.rate)) })} />
                <Input placeholder="Rate" isMonospaced className="!py-1 text-xs" value={mcValueAdded.rateInput} onChange={e => setMcValueAdded({ ...mcValueAdded, rateInput: e.target.value, rate: parseFloat(e.target.value) || 0, total: roundToWhole((mcValueAdded.weight) * (parseFloat(e.target.value) || 0)) })} />
                <div className="flex items-center justify-end font-mono font-bold text-sm">{formatCurrency(mcValueAdded.total)}</div>
              </div>
            </div>
            <div className="border-t border-dashed border-gray-300 pt-2 mt-2">
              <div className="flex justify-between items-center text-xs text-gray-400"><span>{saleType === 'GST' ? 'Taxable' : 'Amount'}</span><span className="font-mono">{formatCurrency(calculatedTotals.baseTaxable)}</span></div>
              <div className="flex justify-between items-center font-bold"><span>GST ({saleType === 'GST' ? '3%' : '0%'})</span><span className="font-mono">{formatCurrency(calculatedTotals.gstAmount)}</span></div>
            </div>
            <div className="flex justify-between items-center py-1 bg-red-50/60 px-2 rounded -mx-2">
              <span className="text-red-700 font-bold text-xs uppercase">Discount (₹)</span>
              <input
                type="number"
                placeholder="0"
                className="w-24 text-right font-mono font-bold text-red-600 border border-red-300 rounded px-2 py-0.5 text-xs bg-white outline-none focus:border-red-500 focus:ring-1 focus:ring-red-300"
                value={discountInput}
                onChange={e => setDiscountInput(e.target.value)}
              />
            </div>
          </div>
          <div className="bg-charcoal-900 rounded p-6 text-center shadow-md">
            <p className="text-xs text-gold-500 font-bold uppercase mb-4">Net Payable</p>
            <div className="inline-flex items-center border-b border-gray-700 pb-2 px-4 gap-3"><span className="text-2xl text-gold-500 opacity-60">₹</span><input type="number" className="bg-transparent text-center text-4xl text-white font-bold outline-none w-64" value={amountPayableInput} onChange={e => handleAmountPayableChange(e.target.value)} /></div>
            <p className="text-[10px] text-gray-400 mt-4 uppercase">{numberToWords(finalPayable)}</p>
          </div>
          <div className="bg-gray-50 p-4 rounded border border-gray-200">
            <h4 className="text-xs font-bold uppercase mb-3 flex items-center gap-2"><CreditCard size={14} /> Add Payment</h4>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <Select value={currentPayment.type} onChange={e => setCurrentPayment({ ...currentPayment, type: e.target.value })} options={[{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }]} />
              <Input
                type="number"
                placeholder="Amount"
                value={currentPayment.amount}
                onChange={e => setCurrentPayment({ ...currentPayment, amount: e.target.value })}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddPayment();
                  }
                }}
              />
            </div>
            <Button type="button" onClick={handleAddPayment} className="w-full bg-gold-500 text-white shadow-md">Add Payment</Button>
          </div>
          {paymentMethods.length > 0 && (
            <div className="border border-gray-200 rounded overflow-hidden">
              <table className="w-full text-xs divide-y divide-gray-100">
                <tbody className="divide-y divide-gray-100">
                  {paymentMethods.map(p => (<tr key={p.id} className="bg-white"><td className="p-2 font-bold uppercase">{p.type}</td><td className="p-2 text-right font-mono font-bold">{formatCurrency(parseFloat(p.amount) || 0)}</td><td className="p-2 text-center w-8"><button type="button" onClick={() => handleRemovePayment(p.id)} className="text-gray-400 hover:text-red-500"><X size={14} /></button></td></tr>))}
                  <tr className="bg-gray-50 font-bold border-t"> <td className="p-2">Paid:</td><td className="p-2 text-right">{formatCurrency(totalPaid)}</td><td></td></tr>
                </tbody>
              </table>
            </div>
          )}
          <div className={`p-3 rounded border flex justify-between items-center font-bold uppercase text-xs ${balanceDue > 0.01 ? 'bg-red-50 text-red-600 border-red-200' : balanceDue < -0.01 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-green-50 text-green-600 border-green-200'}`}>
            <span>{balanceDue > 0.01 ? 'Balance' : balanceDue < -0.01 ? 'Excess / Change' : 'Complete'}</span>
            <span className="font-mono text-sm">{formatCurrency(balanceDue > 0.01 ? balanceDue : balanceDue < -0.01 ? Math.abs(balanceDue) : 0)}</span>
          </div>
        </div>
        <div className="p-6 bg-white border-t border-gray-200 space-y-3">
          <div className="grid grid-cols-4 gap-2 mb-2">
            <Button variant="secondary" size="sm" onClick={() => handleOpenPreview('silver')} className="text-xs border-gold-500/30 text-gold-700 bg-gold-50/40 hover:bg-gold-100/60"><Eye size={14} className="mr-1" /> {saleType === 'GST' ? 'Silver Bill' : 'Silver Estimate'}</Button>
            <Button variant="secondary" size="sm" onClick={() => handleOpenPreview('nosepin')} className="text-xs border-amber-300 text-amber-700 bg-amber-50/50 hover:bg-amber-100/60"><Eye size={14} className="mr-1" /> {saleType === 'GST' ? 'Nose Pin Bill' : 'Nose Pin Estimate'}</Button>
            <Button variant="secondary" size="sm" onClick={() => handleOpenPreview('exchange')} className="text-xs border-pink-200 text-pink-600 hover:bg-pink-50"><Eye size={14} className="mr-1" /> Exchange</Button>
            <Button variant="secondary" size="sm" onClick={() => handleOpenPreview('invoice')} className="text-xs border-gray-200 text-gray-600 hover:bg-gray-50"><Eye size={14} className="mr-1" /> {saleType === 'GST' ? 'Tax Invoice' : 'Estimate'}</Button>
          </div>
          <Button fullWidth onClick={handleSaveBill} className="h-14 text-base shadow-lg" disabled={loading}>
            {loading ? <RefreshCw className="animate-spin mr-2" size={20} /> : <Printer size={20} className="mr-2" />}
            {billId ? 'UPDATE & PRINT' : 'SAVE & PRINT BILL'}
          </Button>
        </div>
      </div>

      {/* CATEGORY SELECTION MODAL FOR DUPLICATE BARCODES */}
      {isCategoryModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-2xl border border-gold-500/30 w-full max-w-2xl overflow-hidden animate-in zoom-in-95">
            <div className="bg-charcoal-900 text-white px-6 py-4 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <Tag className="text-gold-500" size={18} /> Select Category for Barcode [{newItem.barcode}]
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">Multiple items exist with this barcode. Choose the exact category item to buy:</p>
              </div>
              <button onClick={() => setIsCategoryModalOpen(false)} className="text-gray-400 hover:text-white">
                <X size={20} />
              </button>
            </div>

            <div className="p-6 max-h-[60vh] overflow-y-auto space-y-3">
              {matchedBarcodeItems.map((item, idx) => {
                const wt = item.net_weight || item.weight || item.gross_weight || 0;
                return (
                  <div
                    key={item.id || idx}
                    onClick={() => populateSelectedItem(item)}
                    className="p-4 rounded-lg border border-gray-200 hover:border-gold-500 hover:bg-gold-50/50 transition-all cursor-pointer flex items-center justify-between group shadow-sm"
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-full bg-gold-100 text-gold-700 font-bold flex items-center justify-center text-sm uppercase">
                        {item.category?.slice(0, 2) || 'IT'}
                      </div>
                      <div>
                        <h4 className="font-bold text-charcoal-900 group-hover:text-gold-700 text-base">{item.item_name}</h4>
                        <div className="flex items-center gap-3 text-xs text-gray-500 mt-1">
                          <span className="bg-charcoal-100 text-charcoal-800 font-bold px-2 py-0.5 rounded text-[10px] uppercase">
                            Category: {item.category || 'General'}
                          </span>
                          <span>Purity: <strong className="text-charcoal-900">{item.purity || '22K'}</strong></span>
                          <span>Weight: <strong className="text-charcoal-900">{wt}g</strong></span>
                          {item.huid && <span>HUID: <strong className="font-mono">{item.huid}</strong></span>}
                        </div>
                      </div>
                    </div>
                    <Button size="sm" className="bg-charcoal-900 text-white group-hover:bg-gold-600 group-hover:text-white transition-all">
                      Select {item.category || 'Item'}
                    </Button>
                  </div>
                );
              })}
            </div>

            <div className="bg-gray-50 px-6 py-3 border-t border-gray-200 flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => setIsCategoryModalOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
