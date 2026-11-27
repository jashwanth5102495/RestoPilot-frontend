import { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { useToast } from '../hooks/use-toast';
import { Loader2, RefreshCw, ArrowLeft, ShoppingCart, Search, Minus, Plus, Mic } from 'lucide-react';
import { getDishImage, getCategoryFallbackImage } from '../lib/dishImages';
import VoiceOrderModal from '../components/waiter/VoiceOrderModal';

const PublicWaiter = () => {
  const params = useParams<{ slug?: string }>();
  const slug = params.slug || window.location.pathname.replace(/^\/(waiter\/|waiter-pos\/)?/, '').replace(/^\//, '');
  const { toast } = useToast();
  
  const [restaurantName, setRestaurantName] = useState('');
  const [tables, setTables] = useState<any[]>([]);
  const [activeTable, setActiveTable] = useState<any | null>(null);
  
  const [dishes, setDishes] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [cart, setCart] = useState<any[]>([]);
  const [existingOrder, setExistingOrder] = useState<any | null>(null);
  const [orderLoading, setOrderLoading] = useState(false);
  const [pageLoading, setPageLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const [showBillDialog, setShowBillDialog] = useState(false);
  const [billLoading, setBillLoading] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const isSubmittingRef = useRef(false);
  const lastSubmitTimeRef = useRef(0);

  const fetchMenuOnly = async () => {
    try {
      const menuRes = await api.get(`/public/waiter/${slug}/menu`);
      const activeCats = menuRes.data.data.categories || [];
      const activeCatIds = new Set(activeCats.map((c: any) => c._id?.toString()));
      const allDishes = menuRes.data.data.dishes || [];
      const activeDishes = allDishes.filter((d: any) => {
        const catId = typeof d.categoryId === 'object' ? d.categoryId?._id?.toString() : d.categoryId?.toString();
        return !catId || activeCatIds.has(catId);
      });
      setDishes(activeDishes);
    } catch (err) {
      // Background silent refresh
    }
  };

  useEffect(() => {
    fetchInitialData();

    // Auto-poll tables and menu availability every 10 seconds so cashier stock changes sync in real-time
    const pollInterval = setInterval(() => {
      fetchTables();
      fetchMenuOnly();
    }, 10000);

    return () => clearInterval(pollInterval);
  }, [slug]);

  const fetchInitialData = async () => {
    setPageLoading(true);
    try {
      const [tablesRes, menuRes] = await Promise.all([
        api.get(`/public/waiter/${slug}/tables`),
        api.get(`/public/waiter/${slug}/menu`)
      ]);
      
      const rest = tablesRes.data.data.restaurant || menuRes.data.data.restaurant;
      setRestaurantName(rest?.name || 'MYSTERY FAMILY RESTAURANT');
      setTables(tablesRes.data.data.tables || []);
      
      const activeCats = menuRes.data.data.categories || [];
      const activeCatNames = activeCats.map((c: any) => c.name);
      const activeCatIds = new Set(activeCats.map((c: any) => c._id?.toString()));

      const allDishes = menuRes.data.data.dishes || [];
      const activeDishes = allDishes.filter((d: any) => {
        const catId = typeof d.categoryId === 'object' ? d.categoryId?._id?.toString() : d.categoryId?.toString();
        return !catId || activeCatIds.has(catId);
      });

      setDishes(activeDishes);
      setCategories(['All', ...activeCatNames]);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.message || err.message || 'Failed to load Waiter Portal');
    } finally {
      setPageLoading(false);
    }
  };

  const fetchTables = async () => {
    try {
      const tablesRes = await api.get(`/public/waiter/${slug}/tables`);
      setTables(tablesRes.data.data.tables || []);
    } catch (err) {
      console.error(err);
    }
  };

  const refreshOrder = async () => {
    if (!activeTable) return;
    try {
      const res = await api.get(`/public/waiter/${slug}/tables/${activeTable._id}/order`);
      setExistingOrder(res.data.data || null);
      toast({ title: 'Order refreshed' });
    } catch (err) {
      console.error(err);
    }
  };

  const openTable = async (table: any) => {
    setCart([]);
    setActiveTable(table);
    setShowMobileCart(false);
    
    if (table.status === 'OCCUPIED') {
      try {
        const res = await api.get(`/public/waiter/${slug}/tables/${table._id}/order`);
        setExistingOrder(res.data.data || null);
      } catch (err) {
        console.error('Failed to fetch existing order', err);
        setExistingOrder(null);
      }
    } else {
      setExistingOrder(null);
    }
  };

  const addToCart = (dish: any) => {
    if (dish.isAvailable === false) {
      toast({ 
        title: 'Item OVER', 
        description: `"${dish.name}" is marked OVER (Out of Stock) by cashier and cannot be ordered.`, 
        variant: 'destructive' 
      });
      return;
    }
    const existing = cart.find(item => item.dishId === dish._id);
    if (existing) {
      setCart(cart.map(item => item.dishId === dish._id ? { ...item, quantity: item.quantity + 1 } : item));
    } else {
      setCart([...cart, { dishId: dish._id, name: dish.name, price: dish.price, quantity: 1, notes: '' }]);
    }
  };

  const updateQuantity = (dishId: string, delta: number) => {
    setCart(cart.map(item => {
      if (item.dishId === dishId) {
        return { ...item, quantity: Math.max(0, item.quantity + delta) };
      }
      return item;
    }).filter(item => item.quantity > 0));
  };

  const placeOrder = async () => {
    if (cart.length === 0 || !activeTable) return;

    // Check if any items in cart were marked OVER (out of stock)
    const unavailableInCart = cart.find(item => {
      const liveDish = dishes.find(d => d._id === item.dishId);
      return liveDish && liveDish.isAvailable === false;
    });
    if (unavailableInCart) {
      toast({
        title: 'Cannot place order: Item is OVER',
        description: `"${unavailableInCart.name}" is marked OVER (Out of Stock). Please remove it from the cart.`,
        variant: 'destructive'
      });
      return;
    }

    const now = Date.now();
    if (isSubmittingRef.current || now - lastSubmitTimeRef.current < 1500) return;
    isSubmittingRef.current = true;
    lastSubmitTimeRef.current = now;

    setOrderLoading(true);
    try {
      const items = cart.map(item => ({
        dishId: item.dishId,
        quantityChange: item.quantity,
        notes: item.notes
      }));
      await api.post(`/public/waiter/${slug}/tables/${activeTable._id}/order`, { items });
      toast({ title: 'Order sent to Kitchen!' });
      setCart([]);
      fetchTables();
      
      // Refresh the existing order so the waiter sees the updated state without closing the table
      try {
        const res = await api.get(`/public/waiter/${slug}/tables/${activeTable._id}/order`);
        setExistingOrder(res.data.data || null);
      } catch (e) {}
      
    } catch (err: any) {
      toast({ title: 'Failed to send order', description: err.response?.data?.message, variant: 'destructive' });
    } finally {
      setOrderLoading(false);
      setTimeout(() => { isSubmittingRef.current = false; }, 1000);
    }
  };

  const requestBill = async () => {
    if (!activeTable || !existingOrder || billLoading) return;
    const now = Date.now();
    if (isSubmittingRef.current || now - lastSubmitTimeRef.current < 1500) return;
    isSubmittingRef.current = true;
    lastSubmitTimeRef.current = now;

    setBillLoading(true);
    try {
      await api.post(`/public/waiter/${slug}/tables/${activeTable._id}/bill`);
      toast({ title: 'Processing', description: 'Bill is being generated by the billing desk.' });
      const res = await api.get(`/public/waiter/${slug}/tables/${activeTable._id}/order`);
      setExistingOrder(res.data.data || null);
    } catch (err: any) {
      toast({ title: 'Request failed', description: err.response?.data?.message || 'Please try again.', variant: 'destructive' });
    } finally {
      setBillLoading(false);
      setTimeout(() => { isSubmittingRef.current = false; }, 1000);
    }
  };

  const handleVoiceOrderConfirm = async (voiceItems: { dishId: string; quantity: number; notes?: string }[]) => {
    if (!activeTable || voiceItems.length === 0) return;
    const now = Date.now();
    if (isSubmittingRef.current || now - lastSubmitTimeRef.current < 1500) return;
    isSubmittingRef.current = true;
    lastSubmitTimeRef.current = now;

    setOrderLoading(true);
    try {
      const items = voiceItems.map(item => ({
        dishId: item.dishId,
        quantityChange: item.quantity,
        notes: item.notes || 'Voice Order'
      }));
      await api.post(`/public/waiter/${slug}/tables/${activeTable._id}/order`, { items });
      toast({ 
        title: 'Order sent to Kitchen!', 
        description: `${voiceItems.reduce((a, b) => a + b.quantity, 0)} dish(es) placed via voice order.` 
      });
      setCart([]);
      fetchTables();
      
      try {
        const res = await api.get(`/public/waiter/${slug}/tables/${activeTable._id}/order`);
        setExistingOrder(res.data.data || null);
      } catch (e) {}
    } catch (err: any) {
      toast({ title: 'Failed to send order', description: err.response?.data?.message || 'Error', variant: 'destructive' });
      throw err;
    } finally {
      setOrderLoading(false);
      setTimeout(() => { isSubmittingRef.current = false; }, 1000);
    }
  };

  const settleBill = async (paymentMethod: 'CASH' | 'ONLINE') => {
    if (!activeTable || !existingOrder || billLoading) return;
    const now = Date.now();
    if (isSubmittingRef.current || now - lastSubmitTimeRef.current < 1500) return;
    isSubmittingRef.current = true;
    lastSubmitTimeRef.current = now;

    setBillLoading(true);
    try {
      await api.post(`/public/waiter/${slug}/tables/${activeTable._id}/settle`, { paymentMethod });
      toast({ title: 'Bill Settled', description: 'Payment closed and table is now available.' });
      setShowBillDialog(false);
      setCart([]);
      setExistingOrder(null);
      setActiveTable(null);
      fetchTables();
    } catch (err: any) {
      toast({ title: 'Settle failed', description: err.response?.data?.message || 'Please try again.', variant: 'destructive' });
    } finally {
      setBillLoading(false);
      setTimeout(() => { isSubmittingRef.current = false; }, 1000);
    }
  };

  if (pageLoading) {
    return <div className="flex h-screen items-center justify-center"><Loader2 className="w-12 h-12 animate-spin text-primary" /></div>;
  }

  if (error) {
    return <div className="flex h-screen flex-col items-center justify-center p-4 text-center">
      <h1 className="text-2xl font-bold text-red-600 mb-2">Error</h1>
      <p className="text-gray-600">{error}</p>
    </div>;
  }

  const getDishCategoryName = (dish: any) => {
    if (dish.categoryId && typeof dish.categoryId === 'object') return dish.categoryId.name || 'Uncategorized';
    return dish.categoryId || dish.category || 'Uncategorized';
  };

  const filteredDishes = dishes.filter(d => {
    const catName = getDishCategoryName(d);
    const matchesCategory = activeCategory === 'All' || catName === activeCategory;
    const matchesSearch = !searchQuery.trim() || d.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="p-4 md:p-6 bg-slate-50 min-h-screen">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-gray-900">{restaurantName} <span className="text-gray-400 font-normal">| Waiter POS</span></h1>
        {!activeTable && (
          <Button variant="outline" size="sm" onClick={() => { fetchTables(); fetchInitialData(); toast({title: 'Tables & Menu refreshed'}); }} className="gap-2">
            <RefreshCw className="w-4 h-4" /> Refresh
          </Button>
        )}
      </div>

      {!activeTable ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {tables.map(table => (
            <Card 
              key={table._id} 
              className={`cursor-pointer hover:shadow-md transition-shadow h-32 flex flex-col items-center justify-center border-2 ${
                table.status === 'OCCUPIED' ? 'border-orange-500 bg-orange-50' : 'border-transparent hover:border-gray-300 bg-white'
              }`}
              onClick={() => openTable(table)}
            >
              <CardContent className="p-4 text-center flex flex-col items-center justify-center h-full w-full">
                <span className="text-xl font-bold">{table.name || `Table ${table.tableNumber}`}</span>
                <span className={`text-xs font-semibold uppercase mt-2 px-2 py-1 rounded-full ${table.status === 'OCCUPIED' ? 'bg-orange-200 text-orange-800' : 'bg-gray-100 text-gray-600'}`}>
                  {table.status}
                </span>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <div className="flex flex-col h-[calc(100vh-100px)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-3">
            <h2 className="text-xl font-bold">{activeTable.name || `Table ${activeTable.tableNumber}`} Order</h2>
            <div className="flex flex-wrap gap-2">
              <Button 
                onClick={() => setShowVoiceModal(true)} 
                className="bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold gap-2 shadow-sm"
              >
                <Mic className="w-4 h-4 animate-pulse" /> Voice Order
              </Button>
              <Button onClick={refreshOrder} variant="outline" title="Refresh Order" className="px-3 border-gray-300">
                <RefreshCw className="w-4 h-4 text-gray-700" />
              </Button>
              <Button onClick={() => setShowMobileCart(!showMobileCart)} variant="outline" className="gap-2 bg-white text-gray-700 border-gray-300 lg:hidden">
                {showMobileCart ? <ArrowLeft className="w-4 h-4" /> : <ShoppingCart className="w-4 h-4" />}
                {showMobileCart ? 'Back to Menu' : `Current Order (${cart.reduce((a, b) => a + b.quantity, 0)})`}
              </Button>
              <Button onClick={() => setActiveTable(null)} variant="outline">Back to Tables</Button>
            </div>
          </div>
          
          <div className="flex flex-col lg:flex-row gap-6 h-full overflow-hidden">
            {/* Menu Section */}
            <div className={`flex-1 flex-col bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm ${showMobileCart ? 'hidden lg:flex' : 'flex'}`}>
              <div className="p-3 border-b border-gray-100 bg-white">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <Input 
                    placeholder="Search dish name..." 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 pr-10 h-9 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowVoiceModal(true)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md hover:bg-orange-50 text-orange-600 transition-colors"
                    title="Voice Order"
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-3 md:p-4 border-b border-gray-100 flex gap-2 overflow-x-auto bg-gray-50/50 scrollbar-hide">
                {categories.map(cat => (
                  <Button 
                    key={cat} 
                    variant={activeCategory === cat ? 'default' : 'outline'}
                    onClick={() => setActiveCategory(cat)}
                    className="whitespace-nowrap"
                    size="sm"
                  >
                    {cat}
                  </Button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto p-3 md:p-4 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-4 auto-rows-max content-start">
                {filteredDishes.map(dish => {
                  const cartItem = cart.find(item => item.dishId === dish._id);
                  const qty = cartItem ? cartItem.quantity : 0;
                  const isAvailable = dish.isAvailable !== false;

                  return (
                    <Card 
                      key={dish._id} 
                      className={`transition-all flex flex-col shadow-sm rounded-xl border shrink-0 min-h-[170px] md:min-h-[210px] relative overflow-hidden ${
                        !isAvailable
                          ? 'border-red-300 bg-red-50/25 opacity-80 cursor-not-allowed select-none'
                          : qty > 0 
                            ? 'cursor-pointer border-rose-400 ring-2 ring-rose-500/20 bg-rose-50/10' 
                            : 'cursor-pointer border-gray-200 hover:border-gray-300'
                      }`} 
                      onClick={() => {
                        if (!isAvailable) {
                          toast({ 
                            title: 'Item OVER', 
                            description: `"${dish.name}" is marked as OVER (Out of Stock) by cashier and cannot be ordered.`, 
                            variant: 'destructive' 
                          });
                          return;
                        }
                        if (qty === 0) {
                          addToCart(dish);
                        }
                      }}
                    >
                      <div className="relative h-24 md:h-32 shrink-0 bg-gray-100 w-full rounded-t-xl overflow-hidden">
                        <img
                          src={getDishImage(dish)}
                          alt={dish.name}
                          loading="lazy"
                          className={`w-full h-full object-cover rounded-t-xl transition-transform duration-300 ${!isAvailable ? 'grayscale contrast-75' : 'hover:scale-105'}`}
                          onError={(e) => {
                            const target = e.currentTarget;
                            target.onerror = null;
                            target.src = getCategoryFallbackImage(getDishCategoryName(dish));
                          }}
                        />
                        {/* Prominent OVER Badge Overlay when Out of Stock */}
                        {!isAvailable && (
                          <div className="absolute inset-0 bg-black/60 backdrop-blur-[1px] flex flex-col items-center justify-center p-2 z-10 select-none">
                            <span className="bg-red-600 text-white font-black text-sm md:text-base px-3 py-1 rounded shadow-lg tracking-widest border border-white uppercase animate-pulse">
                              OVER
                            </span>
                            <span className="text-[10px] text-white/90 font-bold mt-1 tracking-wider uppercase">
                              OUT OF STOCK
                            </span>
                          </div>
                        )}
                        {isAvailable && qty > 0 && (
                          <div 
                            className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 w-[85%] max-w-[130px] z-10"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-between bg-[#d3455b] hover:bg-[#c2374d] text-white rounded-xl px-2 py-1 shadow-md font-bold select-none border border-white/20 transition-all">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateQuantity(dish._id, -1);
                                }}
                                className="w-6 h-6 md:w-7 md:h-7 flex items-center justify-center hover:bg-black/20 rounded-lg active:scale-90 transition-transform font-bold text-white"
                                title="Decrease"
                              >
                                <Minus className="w-3.5 h-3.5 stroke-[3]" />
                              </button>
                              <span className="font-extrabold text-sm md:text-base px-1 text-white">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateQuantity(dish._id, 1);
                                }}
                                className="w-6 h-6 md:w-7 md:h-7 flex items-center justify-center hover:bg-black/20 rounded-lg active:scale-90 transition-transform font-bold text-white"
                                title="Increase"
                              >
                                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      <CardContent className={`p-3 flex flex-col flex-1 ${qty > 0 ? 'pt-5' : ''}`}>
                        <h3 className={`font-semibold leading-tight mb-1 text-sm md:text-base ${!isAvailable ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{dish.name}</h3>
                        <div className="flex items-center justify-between mt-auto pt-2">
                          <p className={`font-bold text-sm md:text-base ${!isAvailable ? 'text-gray-400' : 'text-primary'}`}>₹{dish.price}</p>
                          {!isAvailable ? (
                            <span className="text-[11px] font-black text-white bg-red-600 px-2.5 py-0.5 rounded shadow-sm tracking-wider uppercase">
                              OVER
                            </span>
                          ) : qty === 0 ? (
                            <span className="text-[11px] font-bold text-gray-500 bg-gray-100 px-2 py-1 rounded-md border border-gray-200">
                              + ADD
                            </span>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>

            {/* Cart Section */}
            <div id="cart-section" className={`w-full lg:w-96 flex-col bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm h-[500px] lg:h-auto lg:mt-0 ${showMobileCart ? 'flex mt-4' : 'hidden lg:flex'}`}>
              <div className="p-3 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between">
                <h3 className="font-bold flex items-center gap-2"><ShoppingCart className="w-5 h-5"/> Current Order</h3>
                <span className="bg-primary text-white text-xs px-2 py-1 rounded-full">{cart.reduce((a, b) => a + b.quantity, 0)} Items</span>
              </div>
              
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {existingOrder && existingOrder.items?.length > 0 && (
                  <div className="mb-4">
                    <h4 className="text-xs font-bold text-gray-500 mb-2 uppercase tracking-wider">Already Sent to Kitchen</h4>
                    <div className="space-y-2">
                      {existingOrder.items.map((item: any, idx: number) => (
                        <div key={idx} className="flex justify-between items-start p-2 bg-orange-50/50 rounded border border-orange-100">
                          <span className="font-medium text-sm text-gray-700">{item.quantity}x {item.dishName}</span>
                          <span className="font-bold text-sm text-gray-700">₹{item.lineTotal}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                
                {cart.length > 0 && existingOrder && existingOrder.items?.length > 0 && (
                  <h4 className="text-xs font-bold text-gray-500 mb-2 uppercase tracking-wider mt-4">New Items</h4>
                )}
                
                {cart.length === 0 && (!existingOrder || !existingOrder.items || existingOrder.items.length === 0) ? (
                  <div className="text-center text-gray-400 mt-10">
                    <ShoppingCart className="w-10 h-10 mx-auto mb-2 opacity-20" />
                    <p className="text-sm">Tap items to add to order</p>
                  </div>
                ) : (
                  cart.map(item => (
                    <div key={item.dishId} className="flex flex-col gap-2 p-3 bg-gray-50 rounded-lg border border-gray-100">
                      <div className="flex justify-between items-start">
                        <span className="font-medium text-sm pr-2">{item.name}</span>
                        <span className="font-bold text-sm text-primary whitespace-nowrap">₹{item.price * item.quantity}</span>
                      </div>
                      <div className="flex justify-between items-center mt-2">
                        <div className="flex items-center gap-3 bg-white rounded-md border border-gray-200">
                          <button onClick={() => updateQuantity(item.dishId, -1)} className="p-1 md:p-2 hover:text-primary transition-colors"><Minus className="w-4 h-4"/></button>
                          <span className="font-medium text-sm w-4 text-center">{item.quantity}</span>
                          <button onClick={() => updateQuantity(item.dishId, 1)} className="p-1 md:p-2 hover:text-primary transition-colors"><Plus className="w-4 h-4"/></button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="p-4 border-t border-gray-100 bg-gray-50">
                <div className="flex justify-between font-bold text-lg mb-4">
                  <span>Total</span>
                  <span className="text-primary">₹{((existingOrder?.total || 0) + cart.reduce((a, b) => a + (b.price * b.quantity), 0)).toFixed(2)}</span>
                </div>
                <Button 
                  className="w-full h-12 text-lg" 
                  disabled={cart.length === 0 || orderLoading}
                  onClick={placeOrder}
                >
                  {orderLoading ? <Loader2 className="w-5 h-5 animate-spin mx-auto" /> : 'Send to Kitchen'}
                </Button>
                {existingOrder && existingOrder.items?.length > 0 && (
                  <>
                    {!existingOrder.billRequestStatus && (
                      <Button
                        variant="outline"
                        className="w-full h-11 mt-2"
                        disabled={billLoading}
                        onClick={() => requestBill()}
                      >
                        Generate Bill
                      </Button>
                    )}
                    {existingOrder.billRequestStatus === 'REQUESTED' && (
                      <Button
                        variant="outline"
                        className="w-full h-11 mt-2 bg-gray-100 text-gray-500"
                        disabled
                      >
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Processing...
                      </Button>
                    )}
                    {existingOrder.billRequestStatus === 'APPROVED' && (
                      <Button
                        variant="default"
                        className="w-full h-11 mt-2 bg-green-600 hover:bg-green-700"
                        disabled={billLoading}
                        onClick={() => setShowBillDialog(true)}
                      >
                        Settle Bill
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Floating Mic Button */}
      {activeTable && (
        <button
          type="button"
          onClick={() => setShowVoiceModal(true)}
          className="fixed bottom-6 right-6 lg:hidden z-40 w-14 h-14 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-2xl flex items-center justify-center active:scale-95 transition-transform border-2 border-white/30"
          title="Voice Order"
        >
          <Mic className="w-6 h-6 animate-pulse" />
        </button>
      )}

      {showVoiceModal && activeTable && (
        <VoiceOrderModal
          isOpen={showVoiceModal}
          onClose={() => setShowVoiceModal(false)}
          activeTable={activeTable}
          dishes={dishes}
          onConfirmOrder={handleVoiceOrderConfirm}
        />
      )}

      {showBillDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-bold text-gray-900">Select payment mode</h3>
            <p className="mt-1 text-sm text-gray-500">Select how the customer paid to close this order.</p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button disabled={billLoading} onClick={() => settleBill('CASH')}>Cash</Button>
              <Button disabled={billLoading} onClick={() => settleBill('ONLINE')}>Online</Button>
            </div>
            <Button variant="ghost" className="mt-2 w-full" onClick={() => setShowBillDialog(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default PublicWaiter;
