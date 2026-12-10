import { useCallback, useEffect, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  SafeAreaView,
  Modal,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Header from '../../components/Header';
import SyncRow from '../../components/SyncRow';
import { useTheme } from '../../hooks/useTheme';
import { useSyncedCollection } from '../../hooks/useSyncedCollection';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { confirmDelete } from '../../utils/confirm';
import { todayKey } from '../../utils/autopay';
import {
  applyFundPrices,
  fetchFundPrices,
  latestNav,
  searchFunds,
} from '../../services/mutualFunds';
import { METALS, applyMetalRates, fetchGoldRate, isMetal, metalRate } from '../../services/goldRate';
import { applyFdGrowth, fdMatured, fdPerDay, fdValue, isGrowingFd } from '../../utils/fd';
import DatePicker from '../../components/DatePicker';
import {
  MARKETS,
  applyStockPrices,
  fetchStockPrices,
  fetchUsdInr,
  isLinkedStock,
  marketOf,
  searchStocks,
  stockValueInr,
  usdFigures,
  usdValues,
} from '../../services/stocks';
import { fetchStockQuotes, fetchStockSplits, fetchUsdInrOn } from '../../services/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applySplits, undoSplit } from '../../utils/splits';
import { findSameStock, mergeStock } from '../../utils/stockMerge';
import { applyCryptoPrices, coinPriceLabel, fetchCoinPrices, fetchCryptoPrices, isLinkedCoin, searchCoins } from '../../services/crypto';
import { addMonths, currentMonthKey, dueDateFor, monthLabel } from '../../utils/debts';
import { isCreditCard, savedCardLabel } from '../../utils/cards';
import { syncSpendCardBill } from '../../utils/spends';
import {
  SIP_CATEGORIES,
  hasSip,
  reverseInstallment,
  sipAmountFor,
  sipDueDate,
  sipHistory,
  sipSourceId,
  upcomingSipMonths,
} from '../../utils/sip';
import HScroll from '../../components/HScroll';
import PortfolioChart from '../../components/PortfolioChart';
import { DEMAT_STORAGE_KEY, accountBalance, accountsOf } from '../../utils/demat';
import DematImportSheet from '../../components/DematImportSheet';
import { mixSlices } from '../../utils/portfolioMix';

const EXPENSES_KEY = '@diarybyte_expenditure';
// The day splits were last checked on this device.
const SPLITS_CHECKED_KEY = '@diarybyte_splits_checked';

// First month a new SIP runs: this month if its day is still to come, else next.
const firstSipMonth = (day) => {
  const today = todayKey();
  const month = today.slice(0, 7);
  return dueDateFor(month, day) >= today ? month : addMonths(month, 1);
};

const STORAGE_KEY = '@diarybyte_investments';

const CATEGORIES = [
  { key: 'Mutual Funds', icon: 'pie-chart-outline', color: '#AF52DE' },
  { key: 'Stocks', icon: 'trending-up-outline', color: '#32ADE6' },
  { key: 'Digital Gold', icon: 'diamond-outline', color: '#FFCC00' },
  { key: 'Digital Silver', icon: 'ellipse-outline', color: '#A8A9AD' },
  { key: 'Digital Platinum', icon: 'sparkles-outline', color: '#8E9AAF' },
  { key: 'Crypto', icon: 'logo-bitcoin', color: '#F7931A' },
  { key: 'FD', icon: 'lock-closed-outline', color: '#34C759' },
];

const DETAIL_PLACEHOLDERS = {
  'Mutual Funds': 'Folio number (optional)',
  Stocks: 'Quantity (e.g. 10 shares)',
  'Digital Gold': 'Weight (e.g. 2.5 g)',
  'Digital Silver': 'Weight (e.g. 100 g)',
  'Digital Platinum': 'Weight (e.g. 5 g)',
  FD: 'Account / note (optional)',
  Crypto: 'Exchange / wallet (e.g. CoinDCX)',
};

const CURRENT_LABELS = {
  FD: 'Maturity value (₹)',
};

const makeId = () =>
  `${Date.now().toString()}-${Math.random().toString(36).slice(2, 8)}`;

const money = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const dollars = (n) => `$${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

// List sorting and the gain/loss filter.
const SORTS = [
  { key: 'default', label: 'Newest first', icon: 'time-outline' },
  { key: 'gainDesc', label: 'Return % · high to low', short: 'Return % ↓', icon: 'trending-up' },
  { key: 'gainAsc', label: 'Return % · low to high', short: 'Return % ↑', icon: 'trending-down' },
  { key: 'investedDesc', label: 'Invested · high to low', short: 'Invested ↓', icon: 'arrow-down' },
  { key: 'investedAsc', label: 'Invested · low to high', short: 'Invested ↑', icon: 'arrow-up' },
];
const GAIN_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'gain', label: 'Gaining', icon: 'caret-up', color: '#2DA44E' },
  { key: 'loss', label: 'Losing', icon: 'caret-down', color: '#E5383B' },
];
const returnPct = (i) => (i.invested > 0 ? ((Number(i.current) || 0) - i.invested) / i.invested : 0);

const categoryMeta = (key) =>
  CATEGORIES.find((c) => c.key === key) || CATEGORIES[0];

const toNum = (text) => parseFloat(String(text ?? '').replace(/[^\d.]/g, ''));

const round2 = (n) => Math.round(n * 100) / 100;

const shortDate = (key) => {
  if (!key) return '';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

// Fund linked to a scheme: valued as units × latest NAV.
const isLinkedFund = (item) => item.category === 'Mutual Funds' && !!item.schemeCode && item.units > 0;

// Gold/silver/platinum locker with grams: valued as grams × the rate per gram.
const isWeighedMetal = (item) => isMetal(item.category) && item.grams > 0 && item.rate > 0;

export default function InvestmentsScreen() {
  const { theme, isDark } = useTheme();
  const { items, loaded, synced, persist, pulling, pullInfo, pullNow } = useSyncedCollection(
    'investments',
    STORAGE_KEY
  );
  const { items: expenses, persist: persistExpenses } = useSyncedCollection('expenditure', EXPENSES_KEY);
  const { items: debts, persist: persistDebts } = useSyncedCollection('debts', '@diarybyte_debts');
  const { items: savedCards } = useSyncedCollection('cards', '@diarybyte_cards');
  const creditCards = savedCards.filter(isCreditCard);
  // New purchase: also record it in this month's expenses or on a credit card bill.
  const [payFrom, setPayFrom] = useState('none'); // 'none' | 'expense' | 'card' | 'demat'
  const [payCardId, setPayCardId] = useState(null);
  const [payDematId, setPayDematId] = useState(null);
  // Demat accounts (My Trading → Demat): a purchase can be paid from one's balance.
  const { items: dematDocs, persist: persistDemat } = useSyncedCollection('demat', DEMAT_STORAGE_KEY);
  const dematAccounts = accountsOf(dematDocs);
  const payDemat = dematAccounts.find((a) => a.id === payDematId) || dematAccounts[0] || null;
  const payDematBalance = payDemat ? accountBalance(payDemat, dematDocs) : 0;
  const [modalVisible, setModalVisible] = useState(false);
  const [showMix, setShowMix] = useState(true);
  const [dematOpen, setDematOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [category, setCategory] = useState('Mutual Funds');
  const [name, setName] = useState('');
  const [invested, setInvested] = useState('');
  const [current, setCurrent] = useState('');
  const [detail, setDetail] = useState('');
  const [note, setNote] = useState('');
  // FD: rate (% a year), interest earned so far, optional maturity date.
  const [fdRate, setFdRate] = useState('');
  const [fdInterest, setFdInterest] = useState('');
  const [fdMaturityOn, setFdMaturityOn] = useState(false);
  const [fdMaturity, setFdMaturity] = useState(null);
  const [filter, setFilter] = useState('all');
  const [sortBy, setSortBy] = useState('default');
  const [sortOpen, setSortOpen] = useState(false);
  const [gainFilter, setGainFilter] = useState('all');

  // Mutual fund linked to a scheme (units × NAV)
  const [schemeCode, setSchemeCode] = useState(null);
  const [nav, setNav] = useState(null);
  const [navDate, setNavDate] = useState(null);
  const [units, setUnits] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [lookupError, setLookupError] = useState(null);

  // Digital gold / silver / platinum (grams × rate)
  const [grams, setGrams] = useState('');
  const [rate, setRate] = useState('');
  const [rateVisible, setRateVisible] = useState(false);
  const [rateDraft, setRateDraft] = useState('');
  const [rateCategory, setRateCategory] = useState('Digital Gold');

  const [refreshing, setRefreshing] = useState(false);
  // Summary card: just the totals unless opened.
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [goldInfo, setGoldInfo] = useState(null);
  const [stockMarket, setStockMarket] = useState('all');

  // Stock linked to a symbol (quantity × live price)
  const [market, setMarket] = useState('IN');
  const [symbol, setSymbol] = useState(null);
  // Crypto linked to a CoinGecko coin (quantity × live ₹ price)
  const [coinId, setCoinId] = useState(null);
  const [coinSymbol, setCoinSymbol] = useState(null);
  const [coinPrice, setCoinPrice] = useState(null);
  const [exchange, setExchange] = useState(null);
  const [quantity, setQuantity] = useState('');
  const [sharePrice, setSharePrice] = useState(null);
  const [fxRate, setFxRate] = useState(null);
  // US stocks: amounts typed in dollars, and ₹ per $ when bought
  const [inUsd, setInUsd] = useState(true);
  const [investRate, setInvestRate] = useState('');
  // US stock: the day you bought, and the ₹/$ looked up for it
  const [boughtOn, setBoughtOn] = useState(null);
  const [boughtOpen, setBoughtOpen] = useState(false);
  const [boughtFx, setBoughtFx] = useState(null); // { rate, rateDate } | { loading } | { error }
  const boughtRef = useRef(null);

  // SIP (form) and the SIP plan sheet
  const [sipOn, setSipOn] = useState(false);
  const [sipAmount, setSipAmount] = useState('');
  const [sipDay, setSipDay] = useState('5');
  const [planId, setPlanId] = useState(null);
  const [planDrafts, setPlanDrafts] = useState({});

  // Per metal: its holdings, the most recently priced one and that rate.
  const metals = Object.fromEntries(
    Object.keys(METALS).map((cat) => {
      const held = items.filter((i) => i.category === cat);
      const latest = [...held]
        .filter((i) => i.rate > 0)
        .sort((a, b) => (b.rateDate || '').localeCompare(a.rateDate || ''))[0];
      return [cat, { held, latest, rate: latest?.rate || null }];
    })
  );
  // Your holdings' rate, else today's live sell rate.
  const metalRateText = (cat) => {
    const value = metals[cat]?.rate || metalRate(goldInfo, cat)?.sell;
    return value ? String(value) : '';
  };

  // ------- live fund prices -------

  // Latest items, so a price refresh that finishes later applies to them
  // rather than to whatever was on screen when it started.
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const applyPrices = useCallback(
    (prices) => {
      const { items: next, updated } = applyFundPrices(itemsRef.current, prices);
      if (updated) persist(next);
    },
    [persist]
  );

  const applyGold = useCallback(
    (rate) => {
      setGoldInfo(rate);
      const { items: next, updated } = applyMetalRates(itemsRef.current, rate, todayKey());
      if (updated) persist(next);
    },
    [persist]
  );

  const applyStocks = useCallback(
    (prices) => {
      const { items: next, updated } = applyStockPrices(itemsRef.current, prices, todayKey());
      if (updated) persist(next);
    },
    [persist]
  );

  const applyCrypto = useCallback(
    (prices) => {
      const { items: next, updated } = applyCryptoPrices(itemsRef.current, prices, todayKey());
      if (updated) persist(next);
    },
    [persist]
  );

  // Splits and bonus issues on linked stocks (checked once a day, or on Refresh):
  // more shares at a lower price, invested unchanged. Shown in a banner with Undo.
  const [splitNote, setSplitNote] = useState(null);
  const checkSplits = useCallback(
    async (force = false) => {
      const stocks = itemsRef.current.filter((i) => i.category === 'Stocks' && i.symbol && i.quantity > 0);
      if (!stocks.length) return;
      const today = todayKey();
      if (!force && (await AsyncStorage.getItem(SPLITS_CHECKED_KEY).catch(() => null)) === today) return;
      const body = await fetchStockSplits([...new Set(stocks.map((i) => i.symbol))]);
      AsyncStorage.setItem(SPLITS_CHECKED_KEY, today).catch(() => {});
      const { items: next, applied } = applySplits(itemsRef.current, body?.splits || {}, today);
      if (!applied.length) return;
      itemsRef.current = next;
      persist(next);
      setSplitNote(applied);
    },
    [persist]
  );
  const undoSplitNote = (a) => {
    const next = itemsRef.current.map((i) => (i.id === a.id ? undoSplit(i, a.date) : i));
    itemsRef.current = next;
    persist(next);
    setSplitNote((list) => (list || []).filter((x) => !(x.id === a.id && x.date === a.date)));
  };

  // Re-price linked funds, gold lockers, stocks and crypto whenever the screen opens.
  useEffect(() => {
    if (!loaded) return;
    fetchFundPrices(itemsRef.current).then(applyPrices).catch(() => {});
    fetchGoldRate().then(applyGold).catch(() => {});
    // Splits first, so the new prices value the adjusted quantity.
    checkSplits()
      .catch(() => {})
      .then(() => fetchStockPrices(itemsRef.current))
      .then(applyStocks)
      .catch(() => {});
    fetchCryptoPrices(itemsRef.current).then(applyCrypto).catch(() => {});
  }, [loaded, applyPrices, applyGold, applyStocks, applyCrypto, checkSplits]);

  // FDs with a rate grow by a day's interest every day.
  useEffect(() => {
    if (!loaded) return;
    const { items: next, updated } = applyFdGrowth(items, todayKey());
    if (updated) persist(next);
  }, [loaded, items, persist]);

  const refreshPrices = async () => {
    setRefreshing(true);
    try {
      await checkSplits(true).catch(() => {});
      const [prices, gold, stocks, crypto] = await Promise.all([
        fetchFundPrices(itemsRef.current),
        fetchGoldRate().catch(() => null),
        fetchStockPrices(itemsRef.current).catch(() => null),
        fetchCryptoPrices(itemsRef.current).catch(() => null),
      ]);
      applyPrices(prices);
      if (gold) applyGold(gold);
      if (stocks) applyStocks(stocks);
      if (crypto) applyCrypto(crypto);
    } finally {
      setRefreshing(false);
    }
  };

  // When a share price was last traded: IST for Indian stocks, the phone's time for US ones.
  const priceTimeLabel = (item) => {
    const d = new Date(item.priceTime);
    if (marketOf(item) === 'US') return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const ist = new Date(d.getTime() + 330 * 60000);
    const pad = (n) => String(n).padStart(2, '0');
    const today = todayKey();
    const day = ist.toISOString().slice(0, 10);
    return `${day === today ? '' : `${shortDate(day)} `}${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())} IST`;
  };
  const linkedStocks = items.filter(isLinkedStock);
  const linkedCoins = items.filter(isLinkedCoin);
  const stocksFetched = linkedStocks.map((i) => i.priceFetchedAt).filter(Boolean).sort().pop();
  const stocksAsOf = linkedStocks.map((i) => i.priceDate).filter(Boolean).sort().pop();
  const usdInrNow = linkedStocks.find((i) => marketOf(i) === 'US' && i.usdInr > 0)?.usdInr;

  const linkedFunds = items.filter(isLinkedFund);
  const pricesAsOf = linkedFunds.map((i) => i.navDate).filter(Boolean).sort().pop();

  // ------- fund search (form) -------

  const runSearch = async () => {
    if (category === 'Stocks') return runStockSearch();
    if (category === 'Crypto') return runCoinSearch();
    if (query.trim().length < 3) return;
    setSearching(true);
    setLookupError(null);
    try {
      const found = await searchFunds(query);
      setResults(found);
      if (!found.length) setLookupError('No funds found. Try a shorter name, e.g. "parag flexi".');
    } catch (_error) {
      setLookupError("Couldn't reach the fund price service. Check your connection, or enter the value yourself.");
    } finally {
      setSearching(false);
    }
  };

  const pickFund = async (fund) => {
    setSchemeCode(fund.schemeCode);
    setName(fund.schemeName);
    setResults([]);
    setQuery('');
    setNav(null);
    setNavDate(null);
    setLookupError(null);
    try {
      const price = await latestNav(fund.schemeCode);
      setNav(price.nav);
      setNavDate(price.navDate);
    } catch (_error) {
      setLookupError("Couldn't get this fund's latest NAV right now. It will update next time you open Investments.");
    }
  };

  const runStockSearch = async () => {
    if (query.trim().length < 2) return;
    setSearching(true);
    setLookupError(null);
    try {
      const found = await searchStocks(query, market);
      setResults(found.map((r) => ({ ...r, key: r.symbol })));
      if (!found.length) {
        setLookupError(
          market === 'IN'
            ? 'No NSE/BSE stocks found. Try the company or symbol, e.g. "infosys" or "INFY".'
            : 'No US stocks found. Try the company or ticker, e.g. "apple" or "AAPL".'
        );
      }
    } catch (_error) {
      setLookupError("Stock search needs your server, which isn't reachable right now. You can enter the value yourself.");
    } finally {
      setSearching(false);
    }
  };

  const runCoinSearch = async () => {
    if (query.trim().length < 2) return;
    setSearching(true);
    setLookupError(null);
    try {
      const found = await searchCoins(query.trim());
      setResults(found.map((c) => ({ ...c, key: c.id })));
      if (!found.length) setLookupError('No coins found. Try the name or ticker, e.g. "bitcoin" or "ETH".');
    } catch (_error) {
      setLookupError("Couldn't search coins right now. You can type a name and enter the value yourself.");
    } finally {
      setSearching(false);
    }
  };

  const pickCoin = async (coin) => {
    setCoinId(coin.id);
    setCoinSymbol(coin.symbol);
    setName(coin.name);
    setResults([]);
    setQuery('');
    setCoinPrice(null);
    setLookupError(null);
    try {
      const body = await fetchCoinPrices([coin.id]);
      const p = body?.prices?.[coin.id];
      if (!p) throw new Error('no price');
      setCoinPrice(p.inr);
    } catch (_error) {
      setLookupError("Couldn't get this coin's price right now. It will update next time you open Investments.");
    }
  };

  const unlinkCoin = () => {
    setCoinId(null);
    setCoinSymbol(null);
    setCoinPrice(null);
  };

  const pickStock = async (stock) => {
    setSymbol(stock.symbol);
    setExchange(stock.exchange || null);
    setName(stock.name);
    setResults([]);
    setQuery('');
    setSharePrice(null);
    setLookupError(null);
    try {
      const body = await fetchStockQuotes([stock.symbol]);
      const quote = body?.quotes?.[stock.symbol];
      if (!quote) throw new Error('no price');
      setSharePrice(quote.price);
      if (body.usdInr) {
        setFxRate(body.usdInr);
        setInvestRate((r) => r || String(body.usdInr));
      }
    } catch (_error) {
      setLookupError("Couldn't get this stock's price right now. It will update next time you open Investments.");
    }
  };

  // Today's ₹ per $, for converting dollar amounts in the form.
  const ensureFxRate = () => {
    if (fxRate) return;
    fetchUsdInr()
      .then((value) => {
        if (!value) return;
        setFxRate(value);
        setInvestRate((r) => r || String(value));
      })
      .catch(() => {});
  };

  // Pick the day you bought: fill in that day's ₹/$ (closing rate).
  const pickBoughtOn = (date) => {
    setBoughtOn(date);
    setBoughtOpen(false);
    boughtRef.current = date;
    if (date > todayKey()) {
      setBoughtFx({ error: 'Pick a day that has already passed.' });
      return;
    }
    setBoughtFx({ loading: true });
    fetchUsdInrOn(date)
      .then((r) => {
        if (boughtRef.current !== date) return;
        if (!(r?.rate > 0)) throw new Error('no rate');
        setInvestRate(String(r.rate));
        setBoughtFx(r);
      })
      .catch(() => {
        if (boughtRef.current === date) setBoughtFx({ error: "Couldn't get that day's dollar rate. Type it in, or try again." });
      });
  };

  const unlinkStock = () => {
    setSymbol(null);
    setExchange(null);
    setSharePrice(null);
  };

  const unlinkFund = () => {
    setSchemeCode(null);
    setNav(null);
    setNavDate(null);
  };

  // ------- gold rate -------

  const openRate = (cat) => {
    setRateCategory(cat);
    setRateDraft(metalRateText(cat));
    setRateVisible(true);
  };

  const saveRate = () => {
    const value = toNum(rateDraft);
    if (!(value > 0)) return;
    persist(
      items.map((i) =>
        i.category === rateCategory && i.grams > 0
          ? { ...i, rate: value, rateDate: todayKey(), rateSource: 'manual', current: round2(i.grams * value) }
          : i
      )
    );
    setRateVisible(false);
  };

  const openAdd = () => {
    setEditingId(null);
    setCategory('Mutual Funds');
    setName('');
    setInvested('');
    setCurrent('');
    setDetail('');
    setNote('');
    setSchemeCode(null);
    setNav(null);
    setNavDate(null);
    setUnits('');
    setQuery('');
    setResults([]);
    setLookupError(null);
    setGrams('');
    setRate('');
    setSipOn(false);
    setSipAmount('');
    setSipDay('5');
    setMarket(stockMarket === 'US' ? 'US' : 'IN');
    setSymbol(null);
    setExchange(null);
    setQuantity('');
    setSharePrice(null);
    setCoinId(null);
    setCoinSymbol(null);
    setCoinPrice(null);
    setFxRate(usdInrNow || null);
    setInUsd(true);
    setInvestRate(usdInrNow ? String(usdInrNow) : '');
    setFdRate('');
    setFdInterest('');
    setFdMaturityOn(false);
    setFdMaturity(null);
    setBoughtOn(null);
    setBoughtOpen(false);
    setBoughtFx(null);
    boughtRef.current = null;
    setPayFrom('none');
    setPayCardId(null);
    setPayDematId(null);
    setModalVisible(true);
  };

  const openEdit = (item) => {
    setEditingId(item.id);
    setCategory(item.category);
    setName(item.name);
    setInvested(item.invested != null ? String(item.invested) : '');
    setCurrent(item.current != null ? String(item.current) : '');
    setDetail(item.detail || '');
    setNote(item.note || '');
    setSchemeCode(item.schemeCode || null);
    setNav(item.nav || null);
    setNavDate(item.navDate || null);
    setUnits(item.units ? String(item.units) : '');
    setQuery('');
    setResults([]);
    setLookupError(null);
    setGrams(item.grams ? String(item.grams) : '');
    setRate(item.rate ? String(item.rate) : metalRateText(item.category));
    setSipOn(hasSip(item));
    setSipAmount(item.sip?.amount ? String(item.sip.amount) : '');
    setSipDay(item.sip?.day ? String(item.sip.day) : '5');
    setMarket(marketOf(item));
    setSymbol(item.symbol || null);
    setExchange(item.exchange || null);
    setQuantity(item.quantity ? String(item.quantity) : '');
    setSharePrice(item.category === 'Crypto' ? null : item.price || null);
    setCoinId(item.coinId || null);
    setCoinSymbol(item.coinSymbol || null);
    setCoinPrice(item.category === 'Crypto' ? item.price || null : null);
    setFxRate(item.usdInr || usdInrNow || null);
    const dollars = marketOf(item) === 'US' && item.investedUsd > 0;
    setInUsd(marketOf(item) === 'US' ? dollars : true);
    setInvestRate(item.investRate ? String(item.investRate) : usdInrNow ? String(usdInrNow) : '');
    if (dollars) {
      setInvested(String(item.investedUsd));
      setCurrent(item.currentUsd ? String(item.currentUsd) : '');
    }
    if (marketOf(item) === 'US' && !item.usdInr && !usdInrNow) ensureFxRate();
    // A growing FD opens with today's interest earned, which becomes the new starting point.
    const fdNow = isGrowingFd(item) ? fdValue(item, todayKey()) : null;
    setFdRate(item.fdRate ? String(item.fdRate) : '');
    setFdInterest(fdNow != null ? String(round2(fdNow - (Number(item.invested) || 0))) : '');
    setFdMaturityOn(!!item.fdMaturity);
    setFdMaturity(item.fdMaturity || null);
    setBoughtOn(item.boughtOn || null);
    setBoughtOpen(false);
    setBoughtFx(null);
    boughtRef.current = item.boughtOn || null;
    setModalVisible(true);
  };

  const fundLinked = category === 'Mutual Funds' && !!schemeCode;
  const stockLinked = category === 'Stocks' && !!symbol;
  const coinLinked = category === 'Crypto' && !!coinId;
  const quantityNum = toNum(quantity);
  const sipAllowed = SIP_CATEGORIES.includes(category);
  const unitsNum = toNum(units);
  const gramsNum = toNum(grams);
  const rateNum = toNum(rate);
  // FD with a rate: worth the amount invested + interest earned so far, and grows daily.
  const fdRateNum = toNum(fdRate);
  const fdGrowing = category === 'FD' && fdRateNum > 0;
  const fdInterestNum = toNum(fdInterest) || 0;
  // Value worked out for the holding, or null when it's entered by hand.
  const autoCurrent = fdGrowing
    ? toNum(invested) > 0
      ? round2(toNum(invested) + fdInterestNum)
      : null
    : fundLinked && unitsNum > 0 && nav > 0
      ? round2(unitsNum * nav)
      : isMetal(category) && gramsNum > 0 && rateNum > 0
        ? round2(gramsNum * rateNum)
        : stockLinked
          ? stockValueInr(quantityNum, sharePrice, market, fxRate)
          : coinLinked
            ? quantityNum > 0 && coinPrice > 0
              ? round2(quantityNum * coinPrice)
              : null
            : null;
  const manualCurrent = !(fundLinked || stockLinked || coinLinked || fdGrowing || (isMetal(category) && gramsNum > 0));
  // US stock with amounts typed in dollars: convert to ₹ for the totals.
  const usdMode = category === 'Stocks' && market === 'US' && inUsd;
  const investRateNum = toNum(investRate);
  const investedInr = usdMode
    ? investRateNum > 0
      ? round2(toNum(invested) * investRateNum)
      : NaN
    : toNum(invested);
  // Adding a stock you already hold: shown in the form, merged on save.
  const sameStock =
    !editingId && (category === 'Stocks' || category === 'Crypto') && (stockLinked || coinLinked || name.trim())
      ? findSameStock(items, {
          category,
          market,
          symbol: stockLinked ? symbol : null,
          coinId: coinLinked ? coinId : null,
          name: name.trim(),
        })
      : null;
  const manualCurrentInr =
    usdMode && manualCurrent ? (fxRate > 0 ? round2(toNum(current) * fxRate) : NaN) : toNum(current);

  const saveItem = () => {
    const investedNum = investedInr;
    const currentNum = autoCurrent ?? (manualCurrent ? manualCurrentInr : NaN);
    if (!name.trim() || !investedNum || !(currentNum > 0)) return;
    const existing = editingId ? items.find((i) => i.id === editingId) : null;
    const gold = isMetal(category) && gramsNum > 0;
    const day = Math.min(28, Math.max(1, Math.round(toNum(sipDay)) || 1));
    const sip =
      sipAllowed && sipOn && toNum(sipAmount) > 0
        ? {
            amount: toNum(sipAmount),
            day,
            // A new SIP starts from its next date: earlier installments are
            // already in the amount invested.
            startMonth: hasSip(existing || {}) ? existing.sip.startMonth : firstSipMonth(day),
          }
        : undefined;
    const entry = {
      // Keep fields the form doesn't show (SIP history, custom amounts...).
      ...existing,
      id: editingId || makeId(),
      category,
      name: name.trim(),
      invested: investedNum,
      current: currentNum,
      detail: detail.trim(),
      note: note.trim(),
      schemeCode: fundLinked ? schemeCode : undefined,
      units: fundLinked ? unitsNum : undefined,
      nav: fundLinked ? nav : undefined,
      navDate: fundLinked ? navDate : undefined,
      grams: gold ? gramsNum : undefined,
      rate: gold ? rateNum : undefined,
      rateDate: gold ? (rateNum === existing?.rate ? existing?.rateDate : todayKey()) : undefined,
      rateSource: gold ? (rateNum === existing?.rate ? existing?.rateSource : 'manual') : undefined,
      market: category === 'Stocks' ? market : undefined,
      symbol: stockLinked ? symbol : undefined,
      exchange: stockLinked ? exchange || undefined : undefined,
      quantity: stockLinked || coinLinked ? quantityNum : undefined,
      price: stockLinked ? sharePrice : coinLinked ? coinPrice : undefined,
      priceCurrency: stockLinked ? (market === 'US' ? 'USD' : 'INR') : coinLinked ? 'INR' : undefined,
      priceDate: stockLinked
        ? sharePrice === existing?.price
          ? existing?.priceDate
          : todayKey()
        : coinLinked
          ? coinPrice === existing?.price
            ? existing?.priceDate
            : todayKey()
          : undefined,
      coinId: coinLinked ? coinId : undefined,
      coinSymbol: coinLinked ? coinSymbol : undefined,
      change24h: coinLinked ? existing?.change24h : undefined,
      usdInr: category === 'Stocks' && market === 'US' ? fxRate || undefined : undefined,
      investedUsd: usdMode ? toNum(invested) : undefined,
      investRate: usdMode ? investRateNum : undefined,
      boughtOn: usdMode ? boughtOn || undefined : undefined,
      currentUsd: usdMode && manualCurrent ? toNum(current) : undefined,
      fdRate: fdGrowing ? fdRateNum : undefined,
      fdInterest: fdGrowing ? fdInterestNum : undefined,
      fdAsOf: fdGrowing ? todayKey() : undefined,
      fdMaturity: fdGrowing && fdMaturityOn && fdMaturity ? fdMaturity : undefined,
      sip,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    // The same stock again: add this purchase to the holding you have.
    const same = editingId ? null : findSameStock(items, entry);
    // Paid for now: put it in this month's expenses or on the card's next bill.
    const payment = editingId ? null : recordPayment(entry.name, investedNum);
    if (payment) entry.payments = [...(entry.payments || []), payment];
    if (same) {
      const merged = mergeStock(same, entry);
      if (payment) merged.payments = [...(same.payments || []), payment];
      persist(items.map((i) => (i.id === same.id ? merged : i)));
    } else {
      persist(editingId ? items.map((i) => (i.id === editingId ? entry : i)) : [entry, ...items]);
    }
    setModalVisible(false);
  };

  // Record a new purchase as spent: an Investment expense this month, or on
  // the credit card's bill for next month (as card spends are). Returns what
  // was recorded, or null.
  const recordPayment = (title, amount) => {
    if (payFrom === 'none' || !(amount > 0)) return null;
    const month = currentMonthKey();
    const id = `invest:${makeId()}`;
    if (payFrom === 'expense') {
      const now = new Date().toISOString();
      persistExpenses([
        { id: makeId(), title: `${title} (investment)`, amount, category: 'Investment', month, date: now, createdAt: now, sourceId: id },
        ...expenses,
      ]);
      return { id, via: 'expense', amount, month };
    }
    if (payFrom === 'demat') {
      if (!payDemat) return null;
      const now = new Date().toISOString();
      persistDemat([
        { id: makeId(), type: 'entry', accountId: payDemat.id, kind: 'invest', date: todayKey(), amount, note: `Bought ${title}`, sourceId: id, createdAt: now, updatedAt: now },
        ...dematDocs,
      ]);
      return { id, via: 'demat', amount, month, accountId: payDemat.id, accountName: payDemat.name };
    }
    const card = creditCards.find((c) => c.id === payCardId);
    if (!card) return null;
    const cardLabel = savedCardLabel(card);
    persistDebts(
      syncSpendCardBill(
        debts,
        { id, source: 'card', amount, month, cardId: card.id, cardLabel },
        id,
        'Includes an investment (added from My Investments)'
      )
    );
    return { id, via: 'card', amount, month, cardId: card.id, cardLabel };
  };

  // ------- SIP plan sheet -------

  const planItem = planId ? items.find((i) => i.id === planId) : null;
  const planMonths = planItem ? upcomingSipMonths(planItem, todayKey(), 6) : [];

  const openPlan = (item) => {
    setPlanId(item.id);
    setPlanDrafts(
      Object.fromEntries(
        upcomingSipMonths(item, todayKey(), 6).map((m) => [m, String(sipAmountFor(item, m))])
      )
    );
  };

  // Save custom amounts; a month left at the usual amount drops its custom entry.
  const savePlan = () => {
    const sipAmounts = { ...planItem.sipAmounts };
    planMonths.forEach((month) => {
      const value = toNum(planDrafts[month]);
      const amount = Number.isFinite(value) ? value : planItem.sip.amount;
      if (amount === planItem.sip.amount) delete sipAmounts[month];
      else sipAmounts[month] = amount;
    });
    persist(items.map((i) => (i.id === planId ? { ...i, sipAmounts, updatedAt: new Date().toISOString() } : i)));
    setPlanId(null);
  };

  // Undo a recorded installment: take it off the holding and out of expenses.
  const undoInstallment = (month) => {
    confirmDelete(
      'Undo SIP installment',
      `Remove the ${monthLabel(month)} installment? It comes off the amount invested and out of My Expenditure.`,
      () => {
        persist(items.map((i) => (i.id === planId ? reverseInstallment(i, month) : i)));
        const sourceId = sipSourceId(planId, month);
        if (expenses.some((e) => e.sourceId === sourceId)) {
          persistExpenses(expenses.filter((e) => e.sourceId !== sourceId));
        }
      }
    );
  };

  // Record a skipped month after all (at the usual amount unless one was set).
  const recordSkipped = (month) => {
    persist(
      items.map((i) => {
        if (i.id !== planId) return i;
        const sipDone = { ...i.sipDone };
        delete sipDone[month];
        const sipAmounts = { ...i.sipAmounts };
        if (!(sipAmountFor(i, month) > 0)) delete sipAmounts[month];
        return { ...i, sipDone, sipAmounts, updatedAt: new Date().toISOString() };
      })
    );
  };

  const deleteItem = (item) => {
    confirmDelete('Delete Investment', `Remove ${item.name}?`, () =>
      persist(items.filter((i) => i.id !== item.id))
    );
  };

  const totalInvested = items.reduce((s, i) => s + (i.invested || 0), 0);
  const totalCurrent = items.reduce((s, i) => s + (i.current || 0), 0);
  const pl = totalCurrent - totalInvested;
  const plPct = totalInvested > 0 ? (pl / totalInvested) * 100 : 0;
  const plColor = pl >= 0 ? '#2DA44E' : '#E5383B';

  const byCategory =
    filter === 'all'
      ? items
      : items.filter(
          (i) =>
            i.category === filter &&
            (filter !== 'Stocks' || stockMarket === 'all' || marketOf(i) === stockMarket)
        );
  // Gaining = worth more than invested; losing = worth less (break-even is neither).
  const byGain =
    gainFilter === 'all'
      ? byCategory
      : byCategory.filter((i) => {
          const pl = (Number(i.current) || 0) - (Number(i.invested) || 0);
          return gainFilter === 'gain' ? pl > 0 : pl < 0;
        });
  const visible =
    sortBy === 'default'
      ? byGain
      : [...byGain].sort((a, b) => {
          if (sortBy === 'gainDesc') return returnPct(b) - returnPct(a);
          if (sortBy === 'gainAsc') return returnPct(a) - returnPct(b);
          if (sortBy === 'investedDesc') return (b.invested || 0) - (a.invested || 0);
          return (a.invested || 0) - (b.invested || 0);
        });
  const sortMeta = SORTS.find((o) => o.key === sortBy);
  const stocks = items.filter((i) => i.category === 'Stocks');
  const marketTotal = (key) =>
    stocks.filter((i) => marketOf(i) === key).reduce((s, i) => s + (i.current || 0), 0);
  // Pie: all holdings by category, or one category's holdings (the gain filter doesn't change it).
  const mix = mixSlices(byCategory, filter === 'all' ? 'category' : 'holding', { categoryOrder: CATEGORIES.map((c) => c.key), dark: isDark });
  const mixTitle =
    filter === 'all'
      ? 'Portfolio mix · by category'
      : `${filter === 'Stocks' && stockMarket !== 'all' ? `${MARKETS.find((m) => m.key === stockMarket).label} stocks` : filter} · by holding`;
  const visibleInvested = visible.reduce((s, i) => s + (i.invested || 0), 0);
  const visibleCurrent = visible.reduce((s, i) => s + (i.current || 0), 0);

  const formValid =
    name.trim() &&
    investedInr > 0 &&
    (autoCurrent > 0 || (manualCurrent && manualCurrentInr > 0)) &&
    (!fundLinked || unitsNum > 0) &&
    (!stockLinked || quantityNum > 0) &&
    (!coinLinked || quantityNum > 0) &&
    (!isMetal(category) || !(gramsNum > 0) || rateNum > 0) &&
    (!sipAllowed || !sipOn || toNum(sipAmount) > 0) &&
    (editingId || payFrom !== 'card' || !!payCardId) &&
    (editingId || payFrom !== 'demat' || !!payDemat);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <Header title="My Investments" subtitle="Savings & investments, all in one place" />

      <View style={styles.content}>
        <SyncRow synced={synced} pulling={pulling} pullInfo={pullInfo} onPull={pullNow} />

        {splitNote?.length ? (
          <View style={[styles.splitBanner, { backgroundColor: theme.surface, borderColor: theme.primary }]}>
            <View style={styles.splitHead}>
              <Ionicons name="git-branch-outline" size={18} color={theme.primary} />
              <Text style={[styles.splitTitle, { color: theme.text }]}>Split / bonus applied</Text>
              <TouchableOpacity onPress={() => setSplitNote(null)} accessibilityLabel="Dismiss">
                <Ionicons name="close" size={18} color={theme.textMuted} />
              </TouchableOpacity>
            </View>
            {splitNote.map((a) => (
              <View key={`${a.id}:${a.date}`} style={styles.splitRow}>
                <Text style={[styles.splitText, { color: theme.textSecondary }]}>
                  <Text style={{ color: theme.text, fontWeight: '700' }}>{a.name}</Text> {a.label} on {shortDate(a.date)}: {a.before} → {a.after} shares (invested unchanged)
                </Text>
                <TouchableOpacity onPress={() => undoSplitNote(a)} accessibilityLabel={`Undo the ${a.name} split`}>
                  <Text style={[styles.splitUndo, { color: theme.primary }]}>Undo</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}

        <View
          style={[
            styles.summaryCard,
            { backgroundColor: theme.surface, borderColor: theme.border, shadowColor: theme.shadow },
          ]}
        >
          <View style={styles.summaryRow}>
            <View style={styles.summaryCol}>
              <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Invested</Text>
              <Text style={[styles.summaryValue, { color: theme.text }]}>{money(totalInvested)}</Text>
            </View>
            <View style={styles.summaryCol}>
              <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Current value</Text>
              <Text style={[styles.summaryValue, { color: theme.text }]}>{money(totalCurrent)}</Text>
            </View>
            <TouchableOpacity
              onPress={() => setSummaryOpen((v) => !v)}
              style={styles.summaryToggle}
              accessibilityLabel={summaryOpen ? 'Hide details' : 'Show details'}
            >
              <Ionicons name={summaryOpen ? 'chevron-up' : 'chevron-down'} size={20} color={theme.primary} />
            </TouchableOpacity>
          </View>
          {summaryOpen ? (
          <>
          <View style={[styles.plRow, { borderTopColor: theme.borderNeutral }]}>
            <Text style={[styles.plLabel, { color: theme.textMuted }]}>
              Overall {pl >= 0 ? 'gain' : 'loss'}
            </Text>
            <Text style={[styles.plValue, { color: plColor }]}>
              {pl >= 0 ? '+' : ''}
              {money(Math.abs(pl))} ({pl >= 0 ? '+' : ''}
              {plPct.toFixed(1)}%)
            </Text>
          </View>
          {linkedFunds.length > 0 || linkedStocks.length > 0 || linkedCoins.length > 0 ? (
            <View style={styles.liveRow}>
              <Ionicons name="pulse-outline" size={15} color={theme.textMuted} />
              <Text style={[styles.liveText, { color: theme.textMuted }]}>
                {linkedFunds.length > 0
                  ? `Mutual funds at latest NAV${pricesAsOf ? ` · ${shortDate(pricesAsOf)}` : ''}`
                  : 'Live prices'}
                {stocksFetched
                  ? ` · shares fetched ${new Date(stocksFetched).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
                  : ''}
              </Text>
              <TouchableOpacity
                onPress={refreshPrices}
                disabled={refreshing}
                style={styles.liveBtn}
                accessibilityLabel="Refresh prices"
              >
                {refreshing ? (
                  <ActivityIndicator size="small" color={theme.primary} />
                ) : (
                  <Ionicons name="refresh" size={17} color={theme.primary} />
                )}
              </TouchableOpacity>
            </View>
          ) : null}
          {linkedStocks.length > 0 ? (
            <View style={styles.liveRow}>
              <Ionicons name="trending-up-outline" size={15} color={theme.textMuted} />
              <Text style={[styles.liveText, { color: theme.textMuted }]}>
                Stocks at latest price{stocksAsOf ? ` · ${shortDate(stocksAsOf)}` : ''}
                {usdInrNow ? ` · $1 = ${money(usdInrNow)}` : ''}
              </Text>
            </View>
          ) : null}
          {Object.entries(METALS).map(([cat, m]) => {
            const info = metals[cat];
            if (!info.held.some((i) => i.grams > 0)) return null;
            return (
              <View key={cat} style={styles.liveRow}>
                <Ionicons name={m.icon} size={15} color={theme.textMuted} />
                <Text style={[styles.liveText, { color: theme.textMuted }]}>
                  {m.label} {info.rate ? `${money(info.rate)}/g` : 'rate not set'}
                  {info.latest?.rateSource === 'live'
                    ? ` · live sell rate${goldInfo ? '' : `, ${shortDate(info.latest.rateDate)}`}`
                    : info.latest?.rateSource === 'estimate'
                      ? ` · est. from international price${goldInfo ? '' : `, ${shortDate(info.latest.rateDate)}`}`
                    : info.latest?.rateDate
                      ? ` · set by you, ${shortDate(info.latest.rateDate)}`
                      : ''}
                </Text>
                <TouchableOpacity
                  onPress={() => openRate(cat)}
                  style={styles.liveBtn}
                  accessibilityLabel={`Update ${m.label.toLowerCase()} rate`}
                >
                  <Text style={[styles.liveLink, { color: theme.primary }]}>Set</Text>
                </TouchableOpacity>
              </View>
            );
          })}
          </>
          ) : null}
        </View>

        <TouchableOpacity onPress={() => router.push('/investments/ai')} activeOpacity={0.85} accessibilityLabel="Open InvestByte AI">
          <LinearGradient colors={['#0EA5A4', '#059669']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.aiCard}>
            <Ionicons name="analytics" size={20} color="#FFF" />
            <View style={styles.flex}>
              <Text style={styles.aiTitle}>InvestByte AI</Text>
              <Text style={styles.aiSub} numberOfLines={1}>
                What to sell, keep or improve in your portfolio
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#FFF" />
          </LinearGradient>
        </TouchableOpacity>

        <View style={styles.filterRow}>
          <HScroll contentContainerStyle={styles.filterChips}>
            <TouchableOpacity
              style={[
                styles.chip,
                {
                  backgroundColor: filter === 'all' ? theme.primary : theme.surface,
                  borderColor: filter === 'all' ? theme.primaryDark : theme.borderNeutral,
                },
              ]}
              onPress={() => setFilter('all')}
            >
              <Text style={[styles.chipText, { color: theme.text }]}>All</Text>
            </TouchableOpacity>
            {CATEGORIES.map((c) => (
              <TouchableOpacity
                key={c.key}
                style={[
                  styles.chip,
                  {
                    backgroundColor: filter === c.key ? c.color : theme.surface,
                    borderColor: filter === c.key ? c.color : theme.borderNeutral,
                  },
                ]}
                onPress={() => {
                  setFilter(c.key);
                  setStockMarket('all');
                }}
              >
                <Text style={[styles.chipText, { color: theme.text }]}>{c.key}</Text>
              </TouchableOpacity>
            ))}
          </HScroll>
        </View>

        {filter === 'Stocks' ? (
          <View style={[styles.segment, { backgroundColor: theme.surfaceAlt }]}>
            {[{ key: 'all', label: 'All stocks' }, ...MARKETS.map((m) => ({ key: m.key, label: `${m.flag} ${m.label} · ${money(marketTotal(m.key))}` }))].map((opt) => (
              <TouchableOpacity
                key={opt.key}
                style={[styles.segmentItem, stockMarket === opt.key && { backgroundColor: theme.sheet }]}
                onPress={() => setStockMarket(opt.key)}
              >
                <Text style={[styles.segmentText, { color: theme.text }]} numberOfLines={1}>
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        <View style={styles.toolRow}>
          <TouchableOpacity
            style={[styles.sortBtn, { backgroundColor: theme.surface, borderColor: sortBy === 'default' ? theme.borderNeutral : theme.primary }]}
            onPress={() => setSortOpen((v) => !v)}
            accessibilityLabel="Sort investments"
          >
            <Ionicons name="swap-vertical" size={15} color={theme.primary} />
            <Text style={[styles.sortText, { color: theme.text }]} numberOfLines={1}>
              {sortBy === 'default' ? 'Sort' : sortMeta.short}
            </Text>
            <Ionicons name={sortOpen ? 'chevron-up' : 'chevron-down'} size={14} color={theme.textMuted} />
          </TouchableOpacity>
          <View style={[styles.gainSeg, { backgroundColor: theme.surfaceAlt }]}>
            {GAIN_FILTERS.map((g) => {
              const on = gainFilter === g.key;
              return (
                <TouchableOpacity
                  key={g.key}
                  style={[styles.gainItem, on && { backgroundColor: theme.sheet }]}
                  onPress={() => setGainFilter(g.key)}
                  accessibilityLabel={`Show ${g.label.toLowerCase()} investments`}
                >
                  {g.icon ? <Ionicons name={g.icon} size={12} color={g.color} /> : null}
                  <Text style={[styles.gainText, { color: on ? theme.text : theme.textSecondary }]}>{g.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        {sortOpen ? (
          <View style={[styles.sortMenu, { backgroundColor: theme.surface, borderColor: theme.borderNeutral }]}>
            {SORTS.map((o) => (
              <TouchableOpacity
                key={o.key}
                style={styles.sortOption}
                onPress={() => {
                  setSortBy(o.key);
                  setSortOpen(false);
                }}
                accessibilityLabel={`Sort by ${o.label}`}
              >
                <Ionicons name={o.icon} size={16} color={sortBy === o.key ? theme.primary : theme.textMuted} />
                <Text style={[styles.sortOptionText, { color: sortBy === o.key ? theme.primary : theme.text }]}>{o.label}</Text>
                {sortBy === o.key ? <Ionicons name="checkmark" size={16} color={theme.primary} /> : null}
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        {visible.length > 0 ? (
          <View style={styles.visibleRow}>
          <Text style={[styles.visibleTotal, styles.flex, { color: theme.textMuted }]}>
            {filter === 'all'
              ? 'All holdings'
              : filter === 'Stocks' && stockMarket !== 'all'
                ? `${MARKETS.find((m) => m.key === stockMarket).label} stocks`
                : filter}
            {gainFilter === 'gain' ? ' · gaining' : gainFilter === 'loss' ? ' · losing' : ''}{' '}
            · invested {money(visibleInvested)} → now{' '}
            {money(visibleCurrent)}
          </Text>
          {mix.length ? (
            <TouchableOpacity
              onPress={() => setShowMix((v) => !v)}
              style={[styles.mixBtn, { borderColor: showMix ? theme.primary : theme.borderNeutral }]}
              accessibilityLabel={showMix ? 'Hide pie chart' : 'Show pie chart'}
            >
              <Ionicons name="pie-chart" size={14} color={showMix ? theme.primary : theme.textMuted} />
              <Text style={[styles.mixBtnText, { color: showMix ? theme.primary : theme.textMuted }]}>Chart</Text>
            </TouchableOpacity>
          ) : null}
          </View>
        ) : null}

        <FlatList
          data={visible}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            showMix && mix.length ? (
              <PortfolioChart
                key={filter}
                slices={mix}
                title={mixTitle}
                onPickSlice={filter === 'all' ? (slice) => CATEGORIES.some((c) => c.key === slice.key) && setFilter(slice.key) : undefined}
              />
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="trending-up-outline" size={56} color={theme.textMuted} />
              <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                {byCategory.length && gainFilter !== 'all'
                  ? `Nothing ${gainFilter === 'gain' ? 'gaining' : 'losing'} here right now.`
                  : 'No investments yet. Tap + to add mutual funds, stocks, gold, silver, platinum, crypto or FDs.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const meta = categoryMeta(item.category);
            const itemPl = (item.current || 0) - (item.invested || 0);
            const itemPlPct =
              item.invested > 0 ? ((item.current - item.invested) / item.invested) * 100 : 0;
            return (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                    shadowColor: theme.shadow,
                  },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View style={[styles.catIcon, { backgroundColor: meta.color + '40' }]}>
                    <Ionicons name={meta.icon} size={19} color="#455A64" />
                  </View>
                  <View style={styles.cardMeta}>
                    <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={[styles.cardSub, { color: theme.textSecondary }]} numberOfLines={isGrowingFd(item) ? 2 : 1}>
                      {isLinkedFund(item)
                        ? `${item.units} units${item.nav ? ` · NAV ₹${item.nav}` : ''}${item.navDate ? ` (${shortDate(item.navDate)})` : ''}`
                        : isWeighedMetal(item)
                          ? `${item.grams} g · ${money(item.rate)}/g`
                          : isLinkedCoin(item)
                            ? `${item.coinSymbol} · ${item.quantity} @ ${coinPriceLabel(item.price)}${item.change24h != null ? ` · ${item.change24h >= 0 ? '▲' : '▼'}${Math.abs(item.change24h)}% 24h` : ''}${item.lots?.length > 1 ? ` · ${item.lots.length} buys` : ''}`
                          : isLinkedStock(item)
                            ? `${MARKETS.find((m) => m.key === marketOf(item)).flag} ${item.symbol} · ${item.quantity} shares @ ${marketOf(item) === 'US' ? `$${item.price}` : money(item.price)}${item.lots?.length > 1 ? ` · ${item.lots.length} buys` : ''}${item.priceTime ? ` · ${priceTimeLabel(item)}` : ''}`
                            : item.category === 'Stocks'
                              ? `${MARKETS.find((m) => m.key === marketOf(item)).flag} ${item.detail || (marketOf(item) === 'US' ? 'US stock' : 'Indian stock')}`
                              : isGrowingFd(item)
                                ? `${item.fdRate}% a year · ${
                                    fdMatured(item, todayKey())
                                      ? `matured ${shortDate(item.fdMaturity)}`
                                      : `+${money(fdPerDay(item))}/day${item.fdMaturity ? ` · matures ${shortDate(item.fdMaturity)} ${item.fdMaturity.slice(0, 4)}` : ''}`
                                  }`
                                : `${item.category}${item.detail ? ` · ${item.detail}` : ''}`}
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.iconBtn} onPress={() => openEdit(item)}>
                    <Ionicons name="create-outline" size={19} color={theme.primaryDark} />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.iconBtn} onPress={() => deleteItem(item)}>
                    <Ionicons name="trash-outline" size={19} color={theme.danger} />
                  </TouchableOpacity>
                </View>

                <View style={styles.amountsRow}>
                  <View style={styles.amountCol}>
                    <Text style={[styles.amountLabel, { color: theme.textMuted }]}>Invested</Text>
                    <Text style={[styles.amountValue, { color: theme.text }]}>
                      {money(item.invested)}
                    </Text>
                    {usdValues(item)?.investedUsd ? (
                      <Text style={[styles.amountUsd, { color: theme.textSecondary }]}>
                        {dollars(usdValues(item).investedUsd)}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons name="arrow-forward" size={14} color={theme.textMuted} />
                  <View style={styles.amountCol}>
                    <Text style={[styles.amountLabel, { color: theme.textMuted }]}>
                      {item.category === 'FD' && !isGrowingFd(item) ? 'Maturity' : 'Current'}
                    </Text>
                    <Text style={[styles.amountValue, { color: theme.text }]}>
                      {money(item.current)}
                    </Text>
                    {usdValues(item)?.currentUsd ? (
                      <Text style={[styles.amountUsd, { color: theme.textSecondary }]}>
                        {dollars(usdValues(item).currentUsd)}
                      </Text>
                    ) : null}
                  </View>
                  <View style={[styles.plBadge, { backgroundColor: itemPl >= 0 ? '#A5D6A740' : '#EF9A9A40' }]}>
                    <Text style={[styles.plBadgeText, { color: itemPl >= 0 ? '#2DA44E' : '#E5383B' }]}>
                      {itemPl >= 0 ? '+' : ''}
                      {itemPlPct.toFixed(1)}%
                    </Text>
                  </View>
                </View>

                {(() => {
                  const usd = usdFigures(item);
                  if (!usd) return null;
                  const usdPct = ((usd.currentUsd - usd.investedUsd) / usd.investedUsd) * 100;
                  return (
                    <Text style={[styles.usdLine, { color: theme.textSecondary }]}>
                      Gain in ${' '}
                      <Text style={{ color: usdPct >= 0 ? '#2DA44E' : '#E5383B' }}>
                        ({usdPct >= 0 ? '+' : ''}
                        {usdPct.toFixed(1)}%)
                      </Text>
                      {item.investRate && item.usdInr ? ` · ₹${item.investRate}/$ then, ₹${item.usdInr}/$ now` : ''}
                    </Text>
                  );
                })()}

                {hasSip(item) ? (
                  <TouchableOpacity
                    style={[styles.sipRow, { borderTopColor: theme.borderNeutral }]}
                    onPress={() => openPlan(item)}
                    accessibilityLabel={`SIP plan for ${item.name}`}
                  >
                    <Ionicons name="repeat-outline" size={15} color={theme.primary} />
                    <Text style={[styles.sipText, { color: theme.textSecondary }]} numberOfLines={1}>
                      SIP {money(item.sip.amount)} on day {item.sip.day}
                      {(() => {
                        const next = upcomingSipMonths(item, todayKey(), 1)[0];
                        return next
                          ? ` · next ${shortDate(sipDueDate(item, next))} ${money(sipAmountFor(item, next))}`
                          : '';
                      })()}
                    </Text>
                    <Text style={[styles.liveLink, { color: theme.primary }]}>Plan</Text>
                  </TouchableOpacity>
                ) : null}

                {item.note ? (
                  <Text style={[styles.note, { color: theme.textSecondary }]} numberOfLines={2}>
                    {item.note}
                  </Text>
                ) : null}
              </View>
            );
          }}
        />
      </View>

      <TouchableOpacity
        style={[styles.fab, { backgroundColor: theme.secondary, shadowColor: theme.secondary }]}
        onPress={openAdd}
        activeOpacity={0.8}
      >
        <Ionicons name="add" size={32} color="#FFF" />
      </TouchableOpacity>

      <DematImportSheet visible={dematOpen} onClose={() => setDematOpen(false)} items={items} persist={persist} />

      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modal, { backgroundColor: theme.sheet }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {editingId ? 'Edit Investment' : 'Add Investment'}
              </Text>

              <Text style={[styles.fieldLabelText, { color: theme.textSecondary }]}>Category</Text>
              <View style={styles.catRow}>
                {CATEGORIES.map((c) => {
                  const selected = category === c.key;
                  return (
                    <TouchableOpacity
                      key={c.key}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected ? c.color : theme.surfaceAlt,
                          borderColor: selected ? c.color : theme.borderNeutral,
                        },
                      ]}
                      onPress={() => {
                        setCategory(c.key);
                        if (isMetal(c.key) && c.key !== category) setRate(metalRateText(c.key));
                        setResults([]);
                        setQuery('');
                        setLookupError(null);
                      }}
                    >
                      <Text style={[styles.chipText, { color: theme.text }]}>{c.key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {category === 'Mutual Funds' && fundLinked ? (
                <View style={[styles.linkedFund, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={2}>
                      {name}
                    </Text>
                    <Text style={[styles.cardSub, { color: theme.textSecondary }]}>
                      {nav ? `NAV ₹${nav}${navDate ? ` · ${shortDate(navDate)}` : ''}` : 'Getting latest NAV…'}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={unlinkFund} style={styles.liveBtn}>
                    <Text style={[styles.liveLink, { color: theme.primary }]}>Change</Text>
                  </TouchableOpacity>
                </View>
              ) : category === 'Mutual Funds' ? (
                <>
                  <View style={styles.searchRow}>
                    <TextInput
                      style={[styles.input, styles.flex, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                      placeholder="Search fund (e.g. parag flexi)"
                      placeholderTextColor={theme.textMuted}
                      value={query}
                      onChangeText={setQuery}
                      onSubmitEditing={runSearch}
                      returnKeyType="search"
                    />
                    <TouchableOpacity
                      style={[styles.searchBtn, { backgroundColor: theme.primary }, query.trim().length < 3 && styles.btnDisabled]}
                      onPress={runSearch}
                      disabled={query.trim().length < 3 || searching}
                      accessibilityLabel="Search funds"
                    >
                      {searching ? (
                        <ActivityIndicator size="small" color={theme.onPrimary} />
                      ) : (
                        <Ionicons name="search" size={20} color={theme.onPrimary} />
                      )}
                    </TouchableOpacity>
                  </View>
                  {results.map((fund) => (
                    <TouchableOpacity
                      key={fund.schemeCode}
                      style={[styles.result, { borderColor: theme.borderNeutral }]}
                      onPress={() => pickFund(fund)}
                    >
                      <Text style={[styles.resultText, { color: theme.text }]}>{fund.schemeName}</Text>
                    </TouchableOpacity>
                  ))}
                  <Text style={[styles.formHint, { color: theme.textMuted }]}>
                    Pick your fund to value it automatically at the latest NAV. Choose the exact plan
                    (Direct/Regular, Growth/IDCW) shown on your statement. Or type a name below and
                    enter the value yourself.
                  </Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                    placeholder="Fund name (if not linking)"
                    placeholderTextColor={theme.textMuted}
                    value={name}
                    onChangeText={setName}
                  />
                </>
              ) : category === 'Stocks' ? (
                <>
                  {editingId ? null : (
                    <TouchableOpacity
                      onPress={() => {
                        setModalVisible(false);
                        setDematOpen(true);
                      }}
                      style={[styles.dematBtn, { borderColor: theme.primary, backgroundColor: theme.surfaceAlt }]}
                      accessibilityLabel="Import from demat account"
                    >
                      <Ionicons name="briefcase-outline" size={18} color={theme.primary} />
                      <View style={styles.flex}>
                        <Text style={[styles.dematTitle, { color: theme.text }]}>Import from demat account</Text>
                        <Text style={[styles.dematSub, { color: theme.textMuted }]}>All your holdings at once: broker Excel / CSV, paste, or Zerodha</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                    </TouchableOpacity>
                  )}
                  <View style={[styles.segment, { backgroundColor: theme.surfaceAlt }]}>
                    {MARKETS.map((m) => (
                      <TouchableOpacity
                        key={m.key}
                        style={[styles.segmentItem, market === m.key && { backgroundColor: theme.sheet }]}
                        onPress={() => {
                          if (m.key === market) return;
                          if (m.key === 'US') ensureFxRate();
                          setMarket(m.key);
                          unlinkStock();
                          setResults([]);
                          setLookupError(null);
                        }}
                      >
                        <Text style={[styles.segmentText, { color: theme.text }]}>
                          {m.flag} {m.label === 'India' ? 'Indian stocks' : 'US stocks'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  {stockLinked ? (
                    <View style={[styles.linkedFund, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral }]}>
                      <View style={styles.flex}>
                        <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={2}>
                          {name}
                        </Text>
                        <Text style={[styles.cardSub, { color: theme.textSecondary }]}>
                          {symbol}
                          {exchange ? ` · ${exchange}` : ''}
                          {sharePrice
                            ? ` · ${market === 'US' ? `$${sharePrice}` : money(sharePrice)}`
                            : ' · getting price…'}
                          {market === 'US' && fxRate ? ` · $1 = ${money(fxRate)}` : ''}
                        </Text>
                      </View>
                      <TouchableOpacity onPress={unlinkStock} style={styles.liveBtn}>
                        <Text style={[styles.liveLink, { color: theme.primary }]}>Change</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <>
                      <View style={styles.searchRow}>
                        <TextInput
                          style={[styles.input, styles.flex, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                          placeholder={market === 'US' ? 'Search (e.g. apple, AAPL)' : 'Search (e.g. infosys, TCS)'}
                          placeholderTextColor={theme.textMuted}
                          value={query}
                          onChangeText={setQuery}
                          onSubmitEditing={runSearch}
                          returnKeyType="search"
                        />
                        <TouchableOpacity
                          style={[styles.searchBtn, { backgroundColor: theme.primary }, query.trim().length < 2 && styles.btnDisabled]}
                          onPress={runSearch}
                          disabled={query.trim().length < 2 || searching}
                          accessibilityLabel="Search stocks"
                        >
                          {searching ? (
                            <ActivityIndicator size="small" color={theme.onPrimary} />
                          ) : (
                            <Ionicons name="search" size={20} color={theme.onPrimary} />
                          )}
                        </TouchableOpacity>
                      </View>
                      {results.map((stock) => (
                        <TouchableOpacity
                          key={stock.symbol}
                          style={[styles.result, { borderColor: theme.borderNeutral }]}
                          onPress={() => pickStock(stock)}
                        >
                          <Text style={[styles.resultText, { color: theme.text }]}>
                            {stock.name}
                            <Text style={{ color: theme.textMuted }}>
                              {' '}· {stock.symbol}
                              {stock.exchange ? ` · ${stock.exchange}` : ''}
                            </Text>
                          </Text>
                        </TouchableOpacity>
                      ))}
                      <Text style={[styles.formHint, { color: theme.textMuted }]}>
                        Pick the stock to value it at its live price
                        {market === 'US' ? ', converted to ₹ at today’s dollar rate' : ''}. Or type a
                        name below and enter the value yourself.
                      </Text>
                      <TextInput
                        style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                        placeholder="Stock name (if not linking)"
                        placeholderTextColor={theme.textMuted}
                        value={name}
                        onChangeText={setName}
                      />
                    </>
                  )}
                </>
              ) : category === 'Crypto' ? (
                coinLinked ? (
                  <View style={[styles.linkedFund, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral }]}>
                    <View style={styles.flex}>
                      <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={2}>
                        {name}
                      </Text>
                      <Text style={[styles.cardSub, { color: theme.textSecondary }]}>
                        {coinSymbol} · {coinPrice ? `${coinPriceLabel(coinPrice)} live` : 'getting price…'}
                      </Text>
                    </View>
                    <TouchableOpacity onPress={unlinkCoin} style={styles.liveBtn}>
                      <Text style={[styles.liveLink, { color: theme.primary }]}>Change</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <>
                    <View style={styles.searchRow}>
                      <TextInput
                        style={[styles.input, styles.flex, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                        placeholder="Search coin (e.g. bitcoin, ETH)"
                        placeholderTextColor={theme.textMuted}
                        value={query}
                        onChangeText={setQuery}
                        onSubmitEditing={runSearch}
                        returnKeyType="search"
                      />
                      <TouchableOpacity
                        style={[styles.searchBtn, { backgroundColor: theme.primary }, query.trim().length < 2 && styles.btnDisabled]}
                        onPress={runSearch}
                        disabled={query.trim().length < 2 || searching}
                        accessibilityLabel="Search coins"
                      >
                        {searching ? (
                          <ActivityIndicator size="small" color={theme.onPrimary} />
                        ) : (
                          <Ionicons name="search" size={20} color={theme.onPrimary} />
                        )}
                      </TouchableOpacity>
                    </View>
                    {results.map((coin) => (
                      <TouchableOpacity
                        key={coin.id}
                        style={[styles.result, { borderColor: theme.borderNeutral }]}
                        onPress={() => pickCoin(coin)}
                      >
                        <Text style={[styles.resultText, { color: theme.text }]}>
                          {coin.name}
                          <Text style={{ color: theme.textMuted }}>
                            {' '}· {coin.symbol}
                            {coin.rank ? ` · #${coin.rank}` : ''}
                          </Text>
                        </Text>
                      </TouchableOpacity>
                    ))}
                    <Text style={[styles.formHint, { color: theme.textMuted }]}>
                      Pick the coin to value it at its live ₹ price (CoinGecko). Or type a name below and enter the
                      value yourself.
                    </Text>
                    <TextInput
                      style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                      placeholder="Coin name (if not linking)"
                      placeholderTextColor={theme.textMuted}
                      value={name}
                      onChangeText={setName}
                    />
                  </>
                )
              ) : (
                <TextInput
                  style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder={
                    category === 'Digital Gold'
                        ? 'Locker (e.g. PhonePe Gold, GPay Gold)'
                        : category === 'Digital Silver'
                          ? 'Locker (e.g. PhonePe Silver, Jar Silver)'
                          : category === 'Digital Platinum'
                            ? 'Locker (e.g. your platinum app)'
                        : 'Bank / FD name'
                  }
                  placeholderTextColor={theme.textMuted}
                  value={name}
                  onChangeText={setName}
                />
              )}
              {lookupError ? <Text style={[styles.formHint, { color: theme.danger }]}>{lookupError}</Text> : null}

              {sameStock ? (
                <Text style={[styles.formHint, { color: theme.primary }]}>
                  You already hold {sameStock.name}
                  {sameStock.quantity
                    ? ` (${sameStock.quantity} ${sameStock.category === 'Crypto' ? sameStock.coinSymbol || 'coins' : 'shares'}, ${money(sameStock.invested)} invested)`
                    : ` (${money(sameStock.invested)} invested)`}
                  . Saving adds this purchase to it
                  {stockLinked || coinLinked ? `: enter only the ${coinLinked ? 'coins' : 'shares'} and amount of this buy` : ''}.
                </Text>
              ) : null}
              {stockLinked ? (
                <TextInput
                  style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder={sameStock ? 'Shares bought this time (e.g. 5)' : 'Shares held (e.g. 25)'}
                  placeholderTextColor={theme.textMuted}
                  keyboardType="decimal-pad"
                  value={quantity}
                  onChangeText={setQuantity}
                />
              ) : null}

              {coinLinked ? (
                <TextInput
                  style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder={`${sameStock ? `${coinSymbol} bought this time` : `${coinSymbol} held`} (e.g. 0.015)`}
                  placeholderTextColor={theme.textMuted}
                  keyboardType="decimal-pad"
                  value={quantity}
                  onChangeText={setQuantity}
                />
              ) : null}

              {fundLinked ? (
                <TextInput
                  style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder="Units held (from your statement, e.g. 152.347)"
                  placeholderTextColor={theme.textMuted}
                  keyboardType="decimal-pad"
                  value={units}
                  onChangeText={setUnits}
                />
              ) : null}

              {isMetal(category) ? (
                <View style={styles.amountRow}>
                  <TextInput
                    style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                    placeholder={`Grams (e.g. ${METALS[category].grams})`}
                    placeholderTextColor={theme.textMuted}
                    keyboardType="decimal-pad"
                    value={grams}
                    onChangeText={setGrams}
                  />
                  <TextInput
                    style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                    placeholder={`${METALS[category].label} rate (₹/g)`}
                    placeholderTextColor={theme.textMuted}
                    keyboardType="decimal-pad"
                    value={rate}
                    onChangeText={setRate}
                  />
                </View>
              ) : null}

              {category === 'Stocks' && market === 'US' ? (
                <View style={[styles.segment, { backgroundColor: theme.surfaceAlt }]}>
                  {[
                    { key: true, label: 'Amounts in $' },
                    { key: false, label: 'Amounts in ₹' },
                  ].map((opt) => (
                    <TouchableOpacity
                      key={String(opt.key)}
                      style={[styles.segmentItem, inUsd === opt.key && { backgroundColor: theme.sheet }]}
                      onPress={() => {
                        if (opt.key === inUsd) return;
                        setInUsd(opt.key);
                        setInvested('');
                        setCurrent('');
                        if (opt.key) ensureFxRate();
                      }}
                    >
                      <Text style={[styles.segmentText, { color: theme.text }]}>{opt.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
              <View style={styles.amountRow}>
                <TextInput
                  style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder={usdMode ? 'Amount invested ($)' : 'Amount invested (₹)'}
                  placeholderTextColor={theme.textMuted}
                  keyboardType="decimal-pad"
                  value={invested}
                  onChangeText={setInvested}
                />
                {manualCurrent ? (
                  <TextInput
                    style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                    placeholder={usdMode ? 'Current value ($)' : CURRENT_LABELS[category] || 'Current value (₹)'}
                    placeholderTextColor={theme.textMuted}
                    keyboardType="decimal-pad"
                    value={current}
                    onChangeText={setCurrent}
                  />
                ) : null}
              </View>
              {category === 'FD' ? (
                <>
                  <View style={styles.amountRow}>
                    <TextInput
                      style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                      placeholder="Interest rate (% a year)"
                      placeholderTextColor={theme.textMuted}
                      keyboardType="decimal-pad"
                      value={fdRate}
                      onChangeText={setFdRate}
                      accessibilityLabel="FD interest rate"
                    />
                    <TextInput
                      style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                      placeholder="Interest earned so far (₹)"
                      placeholderTextColor={theme.textMuted}
                      keyboardType="decimal-pad"
                      value={fdInterest}
                      onChangeText={setFdInterest}
                      accessibilityLabel="FD interest earned so far"
                    />
                  </View>
                  <Text style={[styles.formHint, { color: theme.textMuted }]}>
                    {fdGrowing && toNum(invested) > 0
                      ? `Worth ${money(autoCurrent)} today, then grows by ${money(fdPerDay({ invested: toNum(invested), fdRate: fdRateNum }))} a day${fdMaturityOn && fdMaturity ? ` until ${shortDate(fdMaturity)} ${fdMaturity.slice(0, 4)}` : ''}. Leave "interest earned" blank for a new FD.`
                      : 'Enter the rate to have it grow every day on its own, or leave it blank and type the current value.'}
                  </Text>
                  {fdGrowing ? (
                    <>
                      <TouchableOpacity
                        style={styles.fdToggle}
                        onPress={() => setFdMaturityOn((v) => !v)}
                        accessibilityLabel="FD has a maturity date"
                      >
                        <Ionicons name={fdMaturityOn ? 'checkbox' : 'square-outline'} size={20} color={theme.primary} />
                        <Text style={[styles.fdToggleText, { color: theme.text }]}>
                          Maturity date{fdMaturityOn && fdMaturity ? ` · ${shortDate(fdMaturity)} ${fdMaturity.slice(0, 4)}` : ' (optional)'}
                        </Text>
                      </TouchableOpacity>
                      {fdMaturityOn ? <DatePicker value={fdMaturity} onChange={setFdMaturity} /> : null}
                    </>
                  ) : null}
                </>
              ) : null}
              {usdMode ? (
                <>
                  <TouchableOpacity
                    style={styles.fdToggle}
                    onPress={() => setBoughtOpen((v) => !v)}
                    accessibilityLabel="Date you bought"
                  >
                    <Ionicons name="calendar-outline" size={20} color={theme.primary} />
                    <Text style={[styles.fdToggleText, { color: theme.text }]}>
                      {boughtOn
                        ? `Bought on ${shortDate(boughtOn)} ${boughtOn.slice(0, 4)}`
                        : 'Bought on… (pick the date to fill in that day’s ₹/$)'}
                    </Text>
                  </TouchableOpacity>
                  {boughtOpen ? <DatePicker value={boughtOn} onChange={pickBoughtOn} /> : null}
                  {boughtFx?.loading ? (
                    <Text style={[styles.formHint, { color: theme.textMuted }]}>Looking up that day’s dollar rate…</Text>
                  ) : boughtFx?.error ? (
                    <Text style={[styles.formHint, { color: theme.danger }]}>{boughtFx.error}</Text>
                  ) : boughtFx?.rate ? (
                    <Text style={[styles.formHint, { color: theme.textMuted }]}>
                      ₹{boughtFx.rate}/$ on {shortDate(boughtFx.rateDate)} {boughtFx.rateDate.slice(0, 4)} (closing rate
                      {boughtFx.rateDate !== boughtFx.date ? ', the last trading day before' : ''}). Change it below if your
                      broker charged a different rate.
                    </Text>
                  ) : null}
                  <TextInput
                    style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                    placeholder="₹ per $ when you invested (e.g. 83.5)"
                    placeholderTextColor={theme.textMuted}
                    keyboardType="decimal-pad"
                    value={investRate}
                    onChangeText={setInvestRate}
                  />
                  <Text style={[styles.formHint, { color: theme.textMuted }]}>
                    {investedInr > 0 ? `$${toNum(invested)} invested = ${money(investedInr)} at ₹${investRateNum}/$.` : 'Enter the dollars invested and the rate you paid.'}
                    {manualCurrent && manualCurrentInr > 0
                      ? ` Now $${toNum(current)} = ${money(manualCurrentInr)} at today’s ₹${fxRate}/$.`
                      : manualCurrent && !(fxRate > 0)
                        ? ' Today’s dollar rate isn’t available right now (it comes from your server).'
                        : ''}
                  </Text>
                </>
              ) : null}
              {!manualCurrent ? (
                <View style={[styles.autoValue, { borderColor: theme.borderNeutral }]}>
                  <Text style={[styles.amountLabel, { color: theme.textMuted }]}>Current value</Text>
                  <Text style={[styles.amountValue, { color: theme.text }]}>
                    {autoCurrent ? money(autoCurrent) : '—'}
                  </Text>
                  <Text style={[styles.cardSub, { color: theme.textMuted }]}>
                    {coinLinked
                      ? quantityNum > 0 && coinPrice
                        ? `${quantityNum} ${coinSymbol} × ${coinPriceLabel(coinPrice)}`
                        : `Enter how much ${coinSymbol} you hold to see the value`
                      : stockLinked
                      ? quantityNum > 0 && sharePrice
                        ? market === 'US'
                          ? `${quantityNum} × $${sharePrice} × ₹${fxRate || '—'} per $`
                          : `${quantityNum} shares × ${money(sharePrice)}`
                        : 'Enter your shares to see the value'
                      : fundLinked
                      ? unitsNum > 0 && nav
                        ? `${unitsNum} units × NAV ₹${nav}`
                        : 'Enter your units to see the value'
                      : rateNum > 0
                        ? `${gramsNum} g × ${money(rateNum)}/g`
                        : `Enter the ${METALS[category]?.label.toLowerCase() || 'gold'} rate to see the value`}
                  </Text>
                </View>
              ) : null}
              {category !== 'Mutual Funds' && !isMetal(category) && !stockLinked && category !== 'Crypto' ? (
                <TextInput
                  style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder={DETAIL_PLACEHOLDERS[category] || 'Detail (optional)'}
                  placeholderTextColor={theme.textMuted}
                  value={detail}
                  onChangeText={setDetail}
                />
              ) : category === 'Mutual Funds' ? (
                <TextInput
                  style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                  placeholder={DETAIL_PLACEHOLDERS[category]}
                  placeholderTextColor={theme.textMuted}
                  value={detail}
                  onChangeText={setDetail}
                />
              ) : null}
              {!editingId ? (
                <>
                  <Text style={[styles.fieldLabelText, { color: theme.textSecondary }]}>Paid for it from</Text>
                  <View style={[styles.segment, { backgroundColor: theme.surfaceAlt }]}>
                    {[
                      { key: 'none', label: 'Don’t record' },
                      { key: 'expense', label: 'Expenses' },
                      { key: 'card', label: 'Credit card' },
                      { key: 'demat', label: 'Demat' },
                    ].map((opt) => (
                      <TouchableOpacity
                        key={opt.key}
                        style={[styles.segmentItem, payFrom === opt.key && { backgroundColor: theme.sheet }]}
                        onPress={() => setPayFrom(opt.key)}
                        accessibilityLabel={`Paid from: ${opt.label}`}
                      >
                        <Text style={[styles.segmentText, { color: theme.text }]}>{opt.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  {payFrom === 'card' ? (
                    creditCards.length ? (
                      <View style={styles.catRow}>
                        {creditCards.map((card) => {
                          const selected = payCardId === card.id;
                          return (
                            <TouchableOpacity
                              key={card.id}
                              style={[
                                styles.chip,
                                {
                                  backgroundColor: selected ? theme.primary : theme.surfaceAlt,
                                  borderColor: selected ? theme.primary : theme.borderNeutral,
                                },
                              ]}
                              onPress={() => setPayCardId(card.id)}
                            >
                              <Text style={[styles.chipText, { color: selected ? theme.onPrimary : theme.text }]}>
                                {savedCardLabel(card)}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ) : (
                      <Text style={[styles.formHint, { color: theme.danger }]}>
                        No credit cards saved yet. Add yours in Banking &amp; Cards first.
                      </Text>
                    )
                  ) : null}
                  {payFrom === 'demat' ? (
                    dematAccounts.length ? (
                      <View style={styles.catRow}>
                        {dematAccounts.map((acc) => {
                          const selected = payDemat?.id === acc.id;
                          return (
                            <TouchableOpacity
                              key={acc.id}
                              style={[
                                styles.chip,
                                {
                                  backgroundColor: selected ? theme.primary : theme.surfaceAlt,
                                  borderColor: selected ? theme.primary : theme.borderNeutral,
                                },
                              ]}
                              onPress={() => setPayDematId(acc.id)}
                              accessibilityLabel={`Pay from ${acc.name}`}
                            >
                              <Text style={[styles.chipText, { color: selected ? theme.onPrimary : theme.text }]}>
                                {acc.name} · {money(accountBalance(acc, dematDocs))}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ) : (
                      <Text style={[styles.formHint, { color: theme.danger }]}>
                        No demat account yet. Add yours in My Trading → Demat first.
                      </Text>
                    )
                  ) : null}
                  {payFrom === 'demat' && payDemat && investedInr > payDematBalance ? (
                    <Text style={[styles.formHint, { color: theme.danger }]}>
                      That’s more than the {money(payDematBalance)} in {payDemat.name}. Add the funds in My Trading → Demat, or check the amount.
                    </Text>
                  ) : null}
                  {payFrom !== 'none' && (payFrom !== 'demat' || payDemat) ? (
                    <Text style={[styles.formHint, { color: theme.textMuted }]}>
                      {payFrom === 'demat'
                        ? `${investedInr > 0 ? money(investedInr) : 'The amount invested'} is taken from ${payDemat.name}${investedInr > 0 ? ` (${money(payDematBalance)} → ${money(payDematBalance - investedInr)})` : ''} as "Bought shares" in My Trading → Demat.`
                        : payFrom === 'expense'
                        ? `${investedInr > 0 ? money(investedInr) : 'The amount invested'} is added to My Expenditure for ${monthLabel(currentMonthKey(), true)} as an Investment.`
                        : `${investedInr > 0 ? money(investedInr) : 'The amount invested'} is added to this card’s ${monthLabel(addMonths(currentMonthKey(), 1), true)} bill in My Debts.`}
                    </Text>
                  ) : null}
                </>
              ) : null}
              {sipAllowed ? (
                <>
                  <TouchableOpacity
                    style={styles.checkRow}
                    onPress={() => setSipOn(!sipOn)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: sipOn }}
                  >
                    <Ionicons name={sipOn ? 'checkbox' : 'square-outline'} size={22} color={theme.primary} />
                    <Text style={[styles.checkText, { color: theme.text }]}>Monthly SIP</Text>
                  </TouchableOpacity>
                  {sipOn ? (
                    <>
                      <View style={styles.amountRow}>
                        <TextInput
                          style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                          placeholder="SIP amount (₹/month)"
                          placeholderTextColor={theme.textMuted}
                          keyboardType="decimal-pad"
                          value={sipAmount}
                          onChangeText={setSipAmount}
                        />
                        <TextInput
                          style={[styles.input, styles.smallInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                          placeholder="Day (1–28)"
                          placeholderTextColor={theme.textMuted}
                          keyboardType="number-pad"
                          value={sipDay}
                          onChangeText={setSipDay}
                        />
                      </View>
                      <Text style={[styles.formHint, { color: theme.textMuted }]}>
                        {editingId && hasSip(items.find((i) => i.id === editingId) || {})
                          ? 'Each installment is added on its day: to the amount invested'
                          : `Starts ${monthLabel(firstSipMonth(Math.min(28, Math.max(1, Math.round(toNum(sipDay)) || 1))), true)} (earlier ones are already in what you invested). Each installment is added on its day: to the amount invested`}
                        {fundLinked
                          ? ', as units at that day’s NAV'
                          : isMetal(category) && gramsNum > 0
                            ? ', as grams at the live buy rate'
                            : stockLinked
                              ? ', as shares at the current price'
                              : coinLinked
                                ? `, as ${coinSymbol} at the live price`
                                : ''}
                        {' '}— and to My Expenditure as an Investment. Change any month’s amount from “Plan”.
                      </Text>
                    </>
                  ) : null}
                </>
              ) : null}
              <TextInput
                style={[styles.input, styles.noteInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                placeholder="Note (optional)"
                placeholderTextColor={theme.textMuted}
                value={note}
                onChangeText={setNote}
                multiline
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.cancelBtn, { backgroundColor: theme.surfaceAlt }]}
                  onPress={() => setModalVisible(false)}
                >
                  <Text style={[styles.cancelText, { color: theme.textSecondary }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.saveBtn,
                    { backgroundColor: theme.primary },
                    !formValid && styles.btnDisabled,
                  ]}
                  onPress={saveItem}
                  disabled={!formValid}
                >
                  <Text style={[styles.saveText, { color: theme.onPrimary }]}>
                    {editingId ? 'Update' : 'Save'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* SIP plan: custom amounts for coming months, recorded installments */}
      <Modal visible={!!planItem} transparent animationType="fade" onRequestClose={() => setPlanId(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modal, { backgroundColor: theme.sheet }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {planItem ? (
                <>
                  <Text style={[styles.modalTitle, styles.planTitle, { color: theme.text }]} numberOfLines={2}>
                    {planItem.name}
                  </Text>
                  <Text style={[styles.cardSub, styles.planSub, { color: theme.textSecondary }]}>
                    SIP {money(planItem.sip.amount)} on day {planItem.sip.day}. Set a different amount for
                    any month, or 0 to skip it.
                  </Text>
                  <Text style={[styles.fieldLabelText, { color: theme.textSecondary }]}>Coming up</Text>
                  {planMonths.map((month) => (
                    <View key={month} style={styles.planRow}>
                      <Text style={[styles.planMonth, { color: theme.text }]}>
                        {shortDate(sipDueDate(planItem, month))} {month.slice(0, 4)}
                      </Text>
                      <TextInput
                        style={[styles.input, styles.planInput, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
                        keyboardType="decimal-pad"
                        value={planDrafts[month] ?? ''}
                        onChangeText={(text) => setPlanDrafts((d) => ({ ...d, [month]: text }))}
                        placeholder={String(planItem.sip.amount)}
                        placeholderTextColor={theme.textMuted}
                        accessibilityLabel={`Amount for ${monthLabel(month)}`}
                      />
                    </View>
                  ))}
                  {sipHistory(planItem).length ? (
                    <>
                      <Text style={[styles.fieldLabelText, styles.planHistory, { color: theme.textSecondary }]}>Recorded</Text>
                      {sipHistory(planItem).slice(0, 12).map((h) => (
                        <View key={h.month} style={styles.planRow}>
                          <Text style={[styles.planMonth, { color: h.skipped ? theme.textMuted : theme.text }]}>
                            {monthLabel(h.month)}
                          </Text>
                          <Text style={[styles.planDone, { color: h.skipped ? theme.textMuted : theme.text }]} numberOfLines={1}>
                            {h.skipped
                              ? 'Skipped'
                              : `${money(h.amount)}${h.units ? ` · ${h.units} units` : h.grams ? ` · ${h.grams} g` : ''}`}
                          </Text>
                          <TouchableOpacity
                            onPress={() => (h.skipped ? recordSkipped(h.month) : undoInstallment(h.month))}
                            style={styles.liveBtn}
                          >
                            <Text style={[styles.liveLink, { color: h.skipped ? theme.primary : theme.danger }]}>
                              {h.skipped ? 'Record' : 'Undo'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                    </>
                  ) : null}
                  <View style={styles.modalActions}>
                    <TouchableOpacity
                      style={[styles.cancelBtn, { backgroundColor: theme.surfaceAlt }]}
                      onPress={() => setPlanId(null)}
                    >
                      <Text style={[styles.cancelText, { color: theme.textSecondary }]}>Close</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.saveBtn, { backgroundColor: theme.primary }]} onPress={savePlan}>
                      <Text style={[styles.saveText, { color: theme.onPrimary }]}>Save amounts</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Today's rate for one metal, applied to every locker of it */}
      <Modal visible={rateVisible} transparent animationType="fade" onRequestClose={() => setRateVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modal, { backgroundColor: theme.sheet }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>{METALS[rateCategory].label} rate</Text>
            <TextInput
              style={[styles.input, { backgroundColor: theme.surfaceAlt, borderColor: theme.borderNeutral, color: theme.text }]}
              placeholder={`₹ per gram (e.g. ${METALS[rateCategory].example})`}
              placeholderTextColor={theme.textMuted}
              keyboardType="decimal-pad"
              value={rateDraft}
              onChangeText={setRateDraft}
              autoFocus
            />
            <Text style={[styles.formHint, { color: theme.textMuted }]}>
              The live rate is filled in automatically when available. Set one yourself to use
              your app&apos;s sell rate instead; it updates every {METALS[rateCategory].label.toLowerCase()} locker at once and is
              replaced by the live rate next time it loads.
            </Text>
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.cancelBtn, { backgroundColor: theme.surfaceAlt }]}
                onPress={() => setRateVisible(false)}
              >
                <Text style={[styles.cancelText, { color: theme.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, { backgroundColor: theme.primary }, !(toNum(rateDraft) > 0) && styles.btnDisabled]}
                onPress={saveRate}
                disabled={!(toNum(rateDraft) > 0)}
              >
                <Text style={[styles.saveText, { color: theme.onPrimary }]}>Update all</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { flex: 1, paddingHorizontal: 16, paddingTop: 16 },
  visibleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  splitBanner: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 10, gap: 6 },
  splitHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  splitTitle: { flex: 1, fontSize: 14, fontWeight: '800' },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  splitText: { flex: 1, fontSize: 12, lineHeight: 17 },
  splitUndo: { fontSize: 13, fontWeight: '800' },
  dematBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 12 },
  dematTitle: { fontSize: 14, fontWeight: '700' },
  dematSub: { fontSize: 11, marginTop: 1 },
  mixBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4, marginBottom: 6 },
  mixBtnText: { fontSize: 12, fontWeight: '700' },
  list: { paddingBottom: 90 },
  summaryCard: {
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 3,
  },
  summaryRow: { flexDirection: 'row' },
  summaryToggle: { alignSelf: 'center', padding: 4, marginLeft: 4 },
  summaryCol: { flex: 1 },
  summaryLabel: { fontSize: 12, fontWeight: '600' },
  summaryValue: { fontSize: 22, fontWeight: 'bold', marginTop: 4 },
  plRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    marginTop: 14,
    paddingTop: 12,
  },
  plLabel: { fontSize: 13, fontWeight: '600' },
  plValue: { fontSize: 16, fontWeight: '800' },
  filterRow: { marginBottom: 10 },
  aiCard: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 12 },
  aiTitle: { color: '#FFF', fontSize: 14, fontWeight: '800' },
  aiSub: { color: '#FFFFFFD9', fontSize: 12, marginTop: 1 },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sortBtn: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  sortText: { flexShrink: 1, fontSize: 12, fontWeight: '600' },
  gainSeg: { flexDirection: 'row', borderRadius: 16, padding: 3, marginLeft: 'auto' },
  gainItem: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 13, paddingHorizontal: 9, paddingVertical: 4 },
  gainText: { fontSize: 12, fontWeight: '600' },
  sortMenu: { borderWidth: 1, borderRadius: 14, paddingVertical: 4, marginBottom: 10 },
  sortOption: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  sortOptionText: { flex: 1, fontSize: 14, fontWeight: '500' },
  filterChips: { flexDirection: 'row', gap: 8, paddingRight: 8 },
  chip: { paddingVertical: 7, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1 },
  chipText: { fontSize: 13, fontWeight: '600' },
  visibleTotal: { fontSize: 11, fontWeight: '600', marginBottom: 6 },
  empty: { alignItems: 'center', marginTop: 80 },
  emptyText: { marginTop: 12, fontSize: 14, textAlign: 'center', paddingHorizontal: 40 },
  card: {
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 3,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  catIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  cardMeta: { flex: 1 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { fontSize: 12, marginTop: 2 },
  iconBtn: { padding: 6 },
  amountsRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  amountCol: { flex: 1 },
  amountLabel: { fontSize: 11, fontWeight: '600' },
  amountValue: { fontSize: 15, fontWeight: '700', marginTop: 2 },
  amountUsd: { fontSize: 12, fontWeight: '600', marginTop: 1 },
  plBadge: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 10 },
  plBadgeText: { fontSize: 12, fontWeight: '800' },
  note: { fontSize: 12, marginTop: 8 },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 28,
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
    zIndex: 100,
  },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  modal: { borderRadius: 20, padding: 20, maxHeight: '85%' },
  modalTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 16 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    fontSize: 16,
    marginBottom: 12,
  },
  fieldLabelText: { fontSize: 12, fontWeight: '600', marginBottom: 8, letterSpacing: 0.5 },
  catRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  amountRow: { flexDirection: 'row', gap: 12 },
  smallInput: { flex: 1, minWidth: 0 },
  noteInput: { minHeight: 70, textAlignVertical: 'top' },
  modalActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
  cancelBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, alignItems: 'center' },
  cancelText: { fontSize: 15, fontWeight: '600' },
  saveBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, alignItems: 'center' },
  saveText: { fontSize: 15, fontWeight: '600' },
  btnDisabled: { opacity: 0.4 },
  flex: { flex: 1, minWidth: 0 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  liveText: { flex: 1, fontSize: 12, fontWeight: '600' },
  liveBtn: { paddingHorizontal: 6, paddingVertical: 2, minWidth: 28, alignItems: 'center' },
  liveLink: { fontSize: 13, fontWeight: '700' },
  searchRow: { flexDirection: 'row', gap: 8 },
  searchBtn: { width: 50, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  result: { borderWidth: 1, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, marginBottom: 6 },
  resultText: { fontSize: 13 },
  formHint: { fontSize: 12, marginTop: -4, marginBottom: 12, lineHeight: 17 },
  fdToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, marginBottom: 6 },
  fdToggleText: { fontSize: 14, fontWeight: '600' },
  linkedFund: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
  },
  segment: { flexDirection: 'row', borderRadius: 12, padding: 3, marginBottom: 12 },
  segmentItem: { flex: 1, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 10, alignItems: 'center' },
  segmentText: { fontSize: 12, fontWeight: '600' },
  usdLine: { fontSize: 12, marginTop: 8 },
  sipRow: { flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, marginTop: 10, paddingTop: 8 },
  sipText: { flex: 1, fontSize: 12, fontWeight: '600' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  checkText: { fontSize: 14, fontWeight: '600', flex: 1 },
  planTitle: { marginBottom: 4 },
  planSub: { marginBottom: 14, lineHeight: 17 },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  planMonth: { width: 96, fontSize: 13, fontWeight: '600' },
  planInput: { flex: 1, minWidth: 0, marginBottom: 0, paddingVertical: 8 },
  planDone: { flex: 1, fontSize: 13 },
  planHistory: { marginTop: 12 },
  autoValue: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
});
