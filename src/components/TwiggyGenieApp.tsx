"use client";

import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { BrandLogo, CuisineArt, RatingBar, StickerBadge } from "./CuisineVisual";

type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

type PublicUser = {
  id: string; email: string; name: string; city: string; address: string;
  lat: number; lng: number; diet: Diet; allergens: string[];
  defaultBudget: number; isEvalUser: boolean; createdAt: string;
};

type RestaurantCard = {
  id: string; name: string; city: string; cuisine: string; rating: number;
  price_band: number; lat: number; lng: number; open_hours: string;
  is_open: boolean; is_within_scheduled_hours: boolean;
  eta_minutes: number; distance_km: number; untrusted_restaurant_description: string;
};

type MenuDish = {
  id: string; name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number;
  rating: number; safe_for_user: boolean; blocked_reasons: string[];
};

type CartItemView = {
  dish_id: string; name: string; quantity: number; unit_price: number; line_total: number;
  veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; allergens: string[];
  prep_minutes: number; safe_for_user: boolean; blocked_reasons: string[];
};

type CartView = {
  restaurant: RestaurantCard | null; items: CartItemView[]; subtotal: number;
  item_count: number; eta_minutes: number | null; distance_km: number | null;
  requires_high_value_confirm: boolean;
};

type PreviewView = {
  confirmation_id: string; expires_at: string; restaurant: RestaurantCard;
  items: CartItemView[]; total_amount: number; item_count: number;
  delivery_address: string; eta_minutes: number; distance_km: number;
  requires_high_value_confirm: boolean; high_value_warning: string | null;
};

type OrderItemView = {
  dish_id: string; dish_name: string; quantity: number; unit_price: number; line_total: number;
};

type OrderLifecycleStatus =
  | "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

type OrderView = {
  id: string; restaurant_id: string; restaurant_name: string | null;
  status: OrderLifecycleStatus; can_cancel: boolean; total_amount: number;
  delivery_address: string; eta_minutes: number; confirmation_id: string;
  placed_at: string; cancelled_at: string | null; items: OrderItemView[];
};

type ToolEvent = { name: string; ok: boolean; summary: string; code?: string };

type GenieCards = {
  restaurants?: RestaurantCard[];
  menu?: {
    restaurant: RestaurantCard;
    dishes: MenuDish[];
  } | null;
};

type ChatMessage = {
  id: string; role: "user" | "assistant"; content: string;
  provider?: "gemini" | "groq"; model?: string; fallbackUsed?: boolean;
  toolEvents?: ToolEvent[]; cards?: GenieCards;
};

type ChatResponse = {
  reply: string; provider: "gemini" | "groq"; model: string; fallbackUsed: boolean;
  toolEvents: ToolEvent[]; preview: PreviewView | null; cards?: GenieCards;
  cart: CartView; orders: OrderView[];
};

class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DIET_OPTIONS: Array<{ value: Diet; label: string }> = [
  { value: "veg", label: "Veg" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-veg" },
];
const ALLERGEN_OPTIONS = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;
const CITY_SUGGESTIONS = ["Bengaluru", "Mumbai", "Delhi", "Chennai", "Pune", "Hyderabad", "Kolkata"];
const LIFECYCLE_STEPS: OrderLifecycleStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const EMPTY_CART: CartView = {
  restaurant: null, items: [], subtotal: 0, item_count: 0,
  eta_minutes: null, distance_km: null, requires_high_value_confirm: false,
};

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try { data = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { data = {}; }
  if (!res.ok) {
    const msg = typeof data.error === "string" ? data.error : `Request failed (HTTP ${res.status})`;
    throw new ApiError(msg, res.status, typeof data.code === "string" ? data.code : undefined);
  }
  return data as unknown as T;
}

const formatInr = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
const labelForStatus = (status: OrderLifecycleStatus) => status.replace(/_/g, " ");
const makeMsgId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function cleanChatText(raw: string): string {
  return raw
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*{2,}/g, "")
    .trim();
}

function computeMenuStats(dishes: MenuDish[]) {
  const total = dishes.length;
  const safeCount = dishes.filter((d) => d.safe_for_user).length;
  const avgPrice = total > 0 ? Math.round(dishes.reduce((sum, d) => sum + d.price, 0) / total) : 0;
  const minPrep = total > 0 ? Math.min(...dishes.map((d) => d.prep_minutes)) : 0;
  return { total, safeCount, avgPrice, minPrep };
}

function statusBadgeClass(status: OrderLifecycleStatus): string {
  switch (status) {
    case "PLACED": return "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200";
    case "ACCEPTED": return "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200";
    case "PREPARING": return "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200";
    case "OUT_FOR_DELIVERY": return "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200";
    case "DELIVERED": return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200";
    case "CANCELLED": return "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
  }
}

function vegDotClass(vegType: "veg" | "egg" | "nonveg"): string {
  if (vegType === "veg") return "border-emerald-600 text-emerald-600";
  if (vegType === "egg") return "border-amber-500 text-amber-500";
  return "border-rose-600 text-rose-600";
}

function SpicePips({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <span className="inline-flex items-center gap-0.5" title={`Spice ${clamped}/5`}>
      {[1, 2, 3, 4, 5].map((idx) => (
        <span
          key={idx}
          className={`h-1.5 w-1.5 rounded-full ${idx <= clamped ? "bg-orange-500" : "bg-zinc-200 dark:bg-zinc-700"}`}
        />
      ))}
    </span>
  );
}

export function TwiggyGenieApp() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [notice, setNotice] = useState<{ kind: "error" | "ok"; text: string } | null>(null);

  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");

  const [leftTab, setLeftTab] = useState<"chat" | "browse">("chat");
  const [cart, setCart] = useState<CartView>(EMPTY_CART);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [commerceBusy, setCommerceBusy] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [showBlockedInChat, setShowBlockedInChat] = useState<Record<string, boolean>>({});
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [browseCity, setBrowseCity] = useState("");
  const [browseCuisine, setBrowseCuisine] = useState("");
  const [browseOpenOnly, setBrowseOpenOnly] = useState(false);
  const [browseSafeOnly, setBrowseSafeOnly] = useState(true);
  const [restaurants, setRestaurants] = useState<RestaurantCard[]>([]);
  const [restaurantsLoaded, setRestaurantsLoaded] = useState(false);
  const [browseBusy, setBrowseBusy] = useState(false);
  const [selectedRestaurant, setSelectedRestaurant] = useState<RestaurantCard | null>(null);
  const [menuDishes, setMenuDishes] = useState<MenuDish[]>([]);
  const [menuBusy, setMenuBusy] = useState(false);
  const [menuSearch, setMenuSearch] = useState("");
  const [menuSafeOnly, setMenuSafeOnly] = useState(false);
  const [replacePrompt, setReplacePrompt] = useState<{ dishId: string; dishName: string; message: string } | null>(null);

  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefCity, setPrefCity] = useState("");
  const [prefAddress, setPrefAddress] = useState("");
  const [prefDiet, setPrefDiet] = useState<Diet>("veg");
  const [prefAllergens, setPrefAllergens] = useState<string[]>([]);
  const [prefBudget, setPrefBudget] = useState("500");
  const [prefBusy, setPrefBusy] = useState(false);
  const [prefError, setPrefError] = useState<string | null>(null);

  const flash = useCallback((kind: "error" | "ok", text: string) => setNotice({ kind, text }), []);
  const refreshCart = useCallback(async () => setCart(await apiJson<CartView>("/api/cart")), []);
  const refreshOrders = useCallback(async () => {
    const data = await apiJson<{ orders: OrderView[] }>("/api/orders");
    setOrders(data.orders ?? []);
  }, []);

  const handleSessionReset = useCallback(() => {
    setUser(null); setCart(EMPTY_CART); setOrders([]); setPreview(null); setHighValueAck(false);
    setMessages([]); setShowBlockedInChat({}); setRestaurants([]); setRestaurantsLoaded(false);
    setSelectedRestaurant(null); setMenuDishes([]); setMenuSearch(""); setReplacePrompt(null);
  }, []);

  const loadWorkspace = useCallback(async (activeUser: PublicUser) => {
    setBrowseCity(activeUser.city);
    try {
      const [c, o] = await Promise.all([
        apiJson<CartView>("/api/cart"),
        apiJson<{ orders: OrderView[] }>("/api/orders"),
      ]);
      setCart(c); setOrders(o.orders ?? []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) handleSessionReset();
      else flash("error", err instanceof Error ? err.message : "Failed to load cart/orders.");
    }
  }, [flash, handleSessionReset]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiJson<{ user: PublicUser }>("/api/auth/me");
        if (!active) return;
        setUser(res.user);
        await loadWorkspace(res.user);
      } catch { /* not signed in */ } finally {
        if (active) setBooting(false);
      }
    })();
    return () => { active = false; };
  }, [loadWorkspace]);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, chatBusy]);

  useEffect(() => {
    if (!user) return;
    if (!orders.some((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED")) return;
    const timer = setInterval(() => { refreshOrders().catch(() => {}); }, 10_000);
    return () => clearInterval(timer);
  }, [orders, refreshOrders, user]);

  useEffect(() => { setHighValueAck(false); }, [preview?.confirmation_id]);

  const toggleListItem = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault(); setAuthError(null); setAuthBusy(true);
    try {
      const payload = authMode === "login"
        ? { email, password }
        : {
            email, password, name: name.trim() || undefined,
            city: city.trim(), address: address.trim(), diet, allergens,
            defaultBudget: Math.max(0, Number.parseInt(budget, 10) || 500),
          };
      const data = await apiJson<{ user: PublicUser }>(
        authMode === "login" ? "/api/auth/login" : "/api/auth/signup",
        { method: "POST", body: JSON.stringify(payload) },
      );
      setUser(data.user); setPassword(""); setNotice(null);
      await loadWorkspace(data.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed.");
    } finally { setAuthBusy(false); }
  }

  async function handleLogout() {
    try { await apiJson("/api/auth/logout", { method: "POST" }); } catch { /* ignore */ }
    handleSessionReset(); setNotice(null);
  }

  const loadRestaurants = useCallback(async (overrideCity?: string) => {
    if (!user) return;
    setBrowseBusy(true); setNotice(null);
    try {
      const params = new URLSearchParams();
      const targetCity = (overrideCity || browseCity || user.city).trim();
      if (targetCity) params.set("city", targetCity);
      if (browseCuisine.trim()) params.set("cuisine", browseCuisine.trim());
      if (browseOpenOnly) params.set("is_open", "true");
      if (browseSafeOnly) params.set("diet", user.diet);
      const data = await apiJson<{ restaurants: RestaurantCard[] }>(`/api/restaurants?${params.toString()}`);
      setRestaurants(data.restaurants ?? []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) { handleSessionReset(); return; }
      flash("error", err instanceof Error ? err.message : "Failed to load restaurants.");
    } finally { setRestaurantsLoaded(true); setBrowseBusy(false); }
  }, [browseCity, browseCuisine, browseOpenOnly, browseSafeOnly, flash, handleSessionReset, user]);

  useEffect(() => {
    if (user && leftTab === "browse" && !restaurantsLoaded && !browseBusy) loadRestaurants();
  }, [browseBusy, leftTab, loadRestaurants, restaurantsLoaded, user]);

  async function openRestaurantMenu(r: RestaurantCard) {
    setLeftTab("browse");
    setSelectedRestaurant(r);
    setMenuSearch("");
    setMenuSafeOnly(false);
    setMenuBusy(true);
    setReplacePrompt(null);
    try {
      const data = await apiJson<{ restaurant: RestaurantCard; dishes: MenuDish[] }>(
        `/api/restaurants/${encodeURIComponent(r.id)}/menu`,
      );
      setSelectedRestaurant(data.restaurant); setMenuDishes(data.dishes ?? []);
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Could not load menu.");
    } finally { setMenuBusy(false); }
  }

  async function addDishById(dishId: string, dishName: string, replaceCart = false) {
    setCommerceBusy(true); setNotice(null); setReplacePrompt(null);
    try {
      const updated = await apiJson<CartView>("/api/cart", {
        method: "POST",
        body: JSON.stringify({ dish_id: dishId, quantity: 1, ...(replaceCart ? { replace_cart: true } : {}) }),
      });
      setCart(updated); setPreview(null);
      flash("ok", `Added ${dishName} (${dishId}) to cart.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "CART_RESTAURANT_CONFLICT") {
        setReplacePrompt({ dishId, dishName, message: err.message });
      } else {
        flash("error", err instanceof Error ? err.message : "Could not add item.");
      }
    } finally { setCommerceBusy(false); }
  }

  async function updateCartQty(dishId: string, nextQty: number) {
    setCommerceBusy(true); setNotice(null);
    try {
      const updated = nextQty <= 0
        ? await apiJson<CartView>(`/api/cart?dish_id=${encodeURIComponent(dishId)}`, { method: "DELETE" })
        : await apiJson<CartView>("/api/cart", {
            method: "POST", body: JSON.stringify({ dish_id: dishId, quantity: nextQty, set_quantity: true }),
          });
      setCart(updated); setPreview(null);
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Could not update cart.");
    } finally { setCommerceBusy(false); }
  }

  async function handleClearCart() {
    setCommerceBusy(true); setNotice(null);
    try { setCart(await apiJson<CartView>("/api/cart", { method: "DELETE" })); setPreview(null); }
    catch (err) { flash("error", err instanceof Error ? err.message : "Could not clear cart."); }
    finally { setCommerceBusy(false); }
  }

  async function handlePreviewOrder() {
    setCommerceBusy(true); setNotice(null);
    try { setPreview(await apiJson<PreviewView>("/api/orders/preview", { method: "POST" })); }
    catch (err) { flash("error", err instanceof Error ? err.message : "Could not preview order."); }
    finally { setCommerceBusy(false); }
  }

  async function handlePlaceOrder() {
    if (!preview) return;
    if (preview.requires_high_value_confirm && !highValueAck) {
      flash("error", "Please confirm the high-value order checkbox first."); return;
    }
    setCommerceBusy(true); setNotice(null);
    try {
      await apiJson<{ order: OrderView }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          confirm_high_value: preview.requires_high_value_confirm ? highValueAck : false,
        }),
      });
      setPreview(null); setHighValueAck(false);
      await Promise.all([refreshCart(), refreshOrders()]);
      flash("ok", "Order placed! Tracking live status on the right.");
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Could not place order.");
    } finally { setCommerceBusy(false); }
  }

  async function handleCancelOrder(orderId: string) {
    setCommerceBusy(true); setNotice(null);
    try {
      await apiJson<{ order: OrderView }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" });
      await refreshOrders(); flash("ok", "Order cancelled.");
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Could not cancel order.");
      await refreshOrders().catch(() => {});
    } finally { setCommerceBusy(false); }
  }

  async function sendChat(text: string) {
    const trimmed = text.trim();
    if (!trimmed || chatBusy) return;
    setNotice(null);
    const nextHistory: ChatMessage[] = [...messages, { id: makeMsgId(), role: "user", content: trimmed }];
    setMessages(nextHistory); setChatInput(""); setChatBusy(true);
    try {
      const payloadMessages = nextHistory.slice(-24).map((m) => ({ role: m.role, content: m.content.slice(0, 3900) }));
      const data = await apiJson<ChatResponse>("/api/chat", {
        method: "POST", body: JSON.stringify({ messages: payloadMessages }),
      });
      setMessages((prev) => [...prev, {
        id: makeMsgId(),
        role: "assistant",
        content: cleanChatText(data.reply),
        provider: data.provider,
        model: data.model,
        fallbackUsed: data.fallbackUsed,
        toolEvents: data.toolEvents,
        cards: data.cards,
      }]);
      setCart(data.cart); setOrders(data.orders ?? []);
      if (data.preview) setPreview(data.preview);
      else if (data.toolEvents.some((e) => e.name === "place_order" && e.ok)) setPreview(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) { handleSessionReset(); return; }
      flash("error", err instanceof Error ? err.message : "Genie failed to respond.");
    } finally { setChatBusy(false); }
  }

  function handleChatKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(chatInput); }
  }

  function openPreferences() {
    if (!user) return;
    setPrefCity(user.city); setPrefAddress(user.address); setPrefDiet(user.diet);
    setPrefAllergens(user.allergens); setPrefBudget(String(user.defaultBudget));
    setPrefError(null); setPrefsOpen(true);
  }

  async function savePreferences(e: FormEvent) {
    e.preventDefault(); setPrefBusy(true); setPrefError(null);
    try {
      const data = await apiJson<{ user: PublicUser }>("/api/auth/me", {
        method: "PATCH",
        body: JSON.stringify({
          city: prefCity.trim(), address: prefAddress.trim(), diet: prefDiet,
          allergens: prefAllergens, defaultBudget: Math.max(0, Number.parseInt(prefBudget, 10) || 0),
        }),
      });
      setUser(data.user); setBrowseCity(data.user.city); setPreview(null);
      setRestaurantsLoaded(false); setSelectedRestaurant(null); setMenuDishes([]);
      setPrefsOpen(false); await refreshCart();
      flash("ok", "Preferences updated. Safety checks refreshed.");
    } catch (err) {
      setPrefError(err instanceof Error ? err.message : "Failed to save preferences.");
    } finally { setPrefBusy(false); }
  }

  if (booting) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[#FAF7F2] dark:bg-zinc-950">
        <div className="animate-pulse"><BrandLogo size={48} /></div>
        <div className="text-sm font-medium text-zinc-500">Warming up Twiggy Genie...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[radial-gradient(circle_at_top_left,_#FFEDD5_0%,_#FAF7F2_45%,_#FEF3C7_100%)] dark:bg-none dark:bg-zinc-950">
        <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-[1.05fr_1fr] rounded-3xl overflow-hidden border border-orange-200/70 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xl shadow-orange-950/5">
          <div className="relative p-7 sm:p-9 flex flex-col justify-between bg-gradient-to-br from-orange-600 via-orange-500 to-amber-500 text-white overflow-hidden">
            <div className="absolute inset-0 opacity-15" style={{ backgroundImage: "radial-gradient(#fff 1px, transparent 1px)", backgroundSize: "14px 14px" }} />
            <div className="relative space-y-5">
              <div className="flex items-center gap-3">
                <BrandLogo size={48} />
                <div>
                  <div className="text-xl font-bold tracking-tight">Twiggy Genie</div>
                  <div className="text-xs text-orange-100">Concierge food delivery with real guardrails</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <StickerBadge label="Jain Verified" tone="jain" tilted />
                <StickerBadge label="Allergen Guard" tone="guard" tilted />
                <StickerBadge label="2-Step Checkout" tone="top" tilted />
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold leading-tight">
                Pick what sounds good. Every dish is checked before it hits your cart.
              </h1>
              <p className="text-sm text-orange-50/90 leading-relaxed">
                Real catalog metrics, safe-dish ratios, transparent ratings, and live order tracking powered by MCP.
              </p>
            </div>
            <div className="relative grid grid-cols-3 gap-2 pt-8 text-center">
              {[
                { val: "120", lbl: "Kitchens" },
                { val: "3,000", lbl: "Dishes" },
                { val: "7", lbl: "Allergen Rules" },
              ].map((s) => (
                <div key={s.lbl} className="rounded-2xl bg-white/15 backdrop-blur-sm border border-white/20 py-2.5 px-2">
                  <div className="text-lg font-bold">{s.val}</div>
                  <div className="text-[10px] uppercase tracking-wider text-orange-100">{s.lbl}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-6 sm:p-8 flex flex-col justify-center">
            <div className="grid grid-cols-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 p-1 mb-5 text-sm font-medium">
              <button type="button" onClick={() => { setAuthMode("login"); setAuthError(null); }}
                className={`rounded-lg py-1.5 transition ${authMode === "login" ? "bg-white dark:bg-zinc-900 shadow-xs text-zinc-900 dark:text-white" : "text-zinc-600 dark:text-zinc-400"}`}>
                Log in
              </button>
              <button type="button" onClick={() => { setAuthMode("signup"); setAuthError(null); }}
                className={`rounded-lg py-1.5 transition ${authMode === "signup" ? "bg-white dark:bg-zinc-900 shadow-xs text-zinc-900 dark:text-white" : "text-zinc-600 dark:text-zinc-400"}`}>
                Sign up
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authMode === "signup" && (
                <div>
                  <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Name</label>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name"
                    className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Email</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
                  className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">
                  Password {authMode === "signup" ? "(min 8 chars)" : ""}
                </label>
                <input type="password" required minLength={authMode === "signup" ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
                  className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
              </div>
              {authMode === "signup" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">City</label>
                      <input type="text" required list="twiggy-cities" value={city} onChange={(e) => setCity(e.target.value)}
                        className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Budget (₹)</label>
                      <input type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)}
                        className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Delivery address</label>
                    <input type="text" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Flat, street, landmark"
                      className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Diet</label>
                    <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500">
                      {DIET_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1.5 text-zinc-600 dark:text-zinc-300">Allergens to avoid</label>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGEN_OPTIONS.map((tag) => (
                        <button key={tag} type="button" onClick={() => setAllergens((prev) => toggleListItem(prev, tag))}
                          className={`rounded-full px-2.5 py-1 text-xs border transition ${allergens.includes(tag) ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-200" : "border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300"}`}>
                          {tag.replace("_", " ")}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
              {authError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">{authError}</div>
              )}
              <button type="submit" disabled={authBusy}
                className="w-full rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-semibold text-sm py-2.5 shadow-sm shadow-orange-600/20 transition">
                {authBusy ? "Please wait..." : authMode === "login" ? "Log in" : "Create account"}
              </button>
            </form>
            <datalist id="twiggy-cities">{CITY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
        </div>
      </div>
    );
  }

  const selStats = computeMenuStats(menuDishes);
  const filteredMenu = menuDishes.filter((d) => {
    if (menuSafeOnly && !d.safe_for_user) return false;
    if (menuSearch.trim() && !d.name.toLowerCase().includes(menuSearch.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2] dark:bg-zinc-950">
      <header className="sticky top-0 z-20 border-b border-orange-100 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={36} />
            <div>
              <div className="font-bold text-sm tracking-tight leading-tight">Twiggy Genie</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{user.name} · {user.city}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <StickerBadge label={user.diet} tone={user.diet === "jain" ? "jain" : "safe"} />
            <span className="rounded-full bg-amber-50 text-amber-900 border border-amber-200 dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-200 px-2.5 py-0.5 font-medium">
              Budget {formatInr(user.defaultBudget)}
            </span>
            {user.allergens.length > 0 && (
              <span className="rounded-full bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950 dark:border-rose-900 dark:text-rose-200 px-2.5 py-0.5 font-medium">
                Avoid: {user.allergens.join(", ")}
              </span>
            )}
            <button type="button" onClick={openPreferences} className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium">Preferences</button>
            <button type="button" onClick={handleLogout} className="rounded-xl border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300">Log out</button>
          </div>
        </div>
      </header>

      {(notice || replacePrompt) && (
        <div className="max-w-7xl w-full mx-auto px-4 pt-3 space-y-2">
          {notice && (
            <div className={`rounded-xl border px-3.5 py-2 text-xs flex items-center justify-between gap-3 shadow-xs ${notice.kind === "error" ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200" : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"}`}>
              <span className="font-medium">{notice.text}</span>
              <button type="button" onClick={() => setNotice(null)} className="font-semibold opacity-70 hover:opacity-100">Dismiss</button>
            </div>
          )}
          {replacePrompt && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/60 p-3 text-xs flex flex-wrap items-center justify-between gap-2 shadow-xs">
              <span className="text-amber-900 dark:text-amber-200 font-medium">{replacePrompt.message}</span>
              <div className="flex gap-2">
                <button type="button" disabled={commerceBusy} onClick={() => addDishById(replacePrompt.dishId, replacePrompt.dishName, true)}
                  className="rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-3 py-1 font-semibold">Replace cart</button>
                <button type="button" onClick={() => setReplacePrompt(null)}
                  className="rounded-lg border border-amber-400 px-3 py-1">Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      <main className="max-w-7xl w-full mx-auto px-4 py-4 flex-1 grid grid-cols-1 lg:grid-cols-[1.52fr_1fr] gap-4 items-start">
        <section className="rounded-3xl border border-orange-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm flex flex-col min-h-[640px] max-h-[calc(100vh-110px)] overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800 px-4 py-2.5 bg-orange-50/40 dark:bg-zinc-900">
            <div className="inline-flex rounded-xl bg-white dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700 p-0.5 text-xs font-semibold">
              <button type="button" onClick={() => setLeftTab("chat")}
                className={`px-3.5 py-1.5 rounded-lg transition ${leftTab === "chat" ? "bg-orange-600 text-white shadow-xs" : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900"}`}>
                Genie Concierge
              </button>
              <button type="button" onClick={() => setLeftTab("browse")}
                className={`px-3.5 py-1.5 rounded-lg transition ${leftTab === "browse" ? "bg-orange-600 text-white shadow-xs" : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900"}`}>
                Explore & Menus
              </button>
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate max-w-[260px]" title={user.address}>
              Deliver to: {user.address}
            </div>
          </div>

          {leftTab === "chat" ? (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center py-6 px-4">
                    <div className="mb-3"><BrandLogo size={54} /></div>
                    <div className="flex flex-wrap justify-center gap-2 mb-3">
                      <StickerBadge label="Real Catalog Metrics" tone="top" tilted />
                      <StickerBadge label="Zero Fake Reviews" tone="guard" tilted />
                      <StickerBadge label={`${user.diet} Guard`} tone={user.diet === "jain" ? "jain" : "safe"} tilted />
                    </div>
                    <h2 className="text-lg font-bold tracking-tight mb-1">Hey {user.name}, what sounds good?</h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mb-5 leading-relaxed">
                      Ask for a craving, budget, or restaurant. I pull live kitchen cards, check every dish against your profile, and confirm totals before placing any order.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {[
                        `Best open ${user.diet} kitchens in ${user.city}`,
                        `Find me a meal under ₹${user.defaultBudget}`,
                        "Show me the menu for R001",
                      ].map((prompt) => (
                        <button key={prompt} type="button" onClick={() => sendChat(prompt)}
                          className="rounded-full bg-[#FAF7F2] dark:bg-zinc-800 border border-orange-200 dark:border-zinc-700 hover:border-orange-500 hover:bg-orange-50 px-3.5 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200 transition">
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m) => {
                    if (m.role === "user") {
                      return (
                        <div key={m.id} className="flex justify-end">
                          <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-orange-600 text-white px-4 py-2.5 text-sm shadow-xs whitespace-pre-wrap break-words">
                            {m.content}
                          </div>
                        </div>
                      );
                    }
                    const restCards = m.cards?.restaurants ?? [];
                    const chatMenu = m.cards?.menu ?? null;
                    const mStats = chatMenu ? computeMenuStats(chatMenu.dishes) : null;
                    const showAll = Boolean(showBlockedInChat[m.id]);
                    const visibleDishes = chatMenu
                      ? (showAll ? chatMenu.dishes : chatMenu.dishes.filter((d) => d.safe_for_user)).slice(0, showAll ? 12 : 6)
                      : [];
                    const blockedCount = chatMenu && mStats ? mStats.total - mStats.safeCount : 0;

                    return (
                      <div key={m.id} className="flex items-start gap-2.5">
                        <div className="mt-0.5"><BrandLogo size={26} /></div>
                        <div className="flex-1 min-w-0 space-y-2.5">
                          <div className="max-w-[92%] rounded-2xl rounded-tl-sm bg-[#FAF7F2] dark:bg-zinc-800 border border-orange-100 dark:border-zinc-700/80 px-4 py-2.5 text-sm leading-relaxed text-zinc-900 dark:text-zinc-100 whitespace-pre-wrap break-words">
                            {cleanChatText(m.content)}
                          </div>

                          {restCards.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-[96%]">
                              {restCards.map((r) => (
                                <div key={`${m.id}-${r.id}`} className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden shadow-xs hover:border-orange-400 transition">
                                  <div className="relative">
                                    <CuisineArt cuisine={r.cuisine} />
                                    <div className="absolute top-2 left-2 flex flex-wrap gap-1.5">
                                      {!r.is_open ? <StickerBadge label="Closed" tone="closed" tilted />
                                        : r.rating >= 4.5 ? <StickerBadge label="Top Pick" tone="top" tilted />
                                        : r.eta_minutes <= 25 ? <StickerBadge label="Fast" tone="fast" tilted />
                                        : null}
                                      {r.is_open && !r.is_within_scheduled_hours && <StickerBadge label="Late Hrs" tone="late" />}
                                    </div>
                                    <span className="absolute top-2 right-2 rounded-full bg-black/55 backdrop-blur-xs text-white px-2 py-0.5 text-[10px] font-mono">{r.id}</span>
                                  </div>
                                  <div className="p-3 space-y-1.5">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="font-semibold text-sm leading-snug">{r.name}</div>
                                      <span className="text-[11px] font-semibold text-zinc-500 shrink-0">{"₹".repeat(r.price_band)}</span>
                                    </div>
                                    <RatingBar rating={r.rating} />
                                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex flex-wrap gap-x-2">
                                      <span>{r.eta_minutes} min</span>
                                      <span>{r.distance_km} km</span>
                                      <span>{r.open_hours}</span>
                                    </div>
                                    <button type="button" onClick={() => openRestaurantMenu(r)}
                                      className="mt-1 w-full rounded-xl bg-zinc-900 hover:bg-orange-600 dark:bg-zinc-100 dark:hover:bg-orange-500 dark:text-zinc-900 text-white py-1.5 text-xs font-semibold transition">
                                      Explore Menu
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {chatMenu && mStats && (
                            <div className="max-w-[96%] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 shadow-xs space-y-2.5">
                              <div className="flex items-center gap-3">
                                <CuisineArt cuisine={chatMenu.restaurant.cuisine} compact />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-bold text-sm truncate">{chatMenu.restaurant.name}</span>
                                    <span className="font-mono text-[10px] text-zinc-500">{chatMenu.restaurant.id}</span>
                                    {!chatMenu.restaurant.is_open && <StickerBadge label="Closed" tone="closed" />}
                                    {chatMenu.restaurant.is_open && !chatMenu.restaurant.is_within_scheduled_hours && <StickerBadge label="Off-hours" tone="offhours" />}
                                  </div>
                                  <RatingBar rating={chatMenu.restaurant.rating} />
                                  <div className="flex flex-wrap gap-1.5 mt-1 text-[10px] font-medium">
                                    <span className="rounded-full bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 px-2 py-0.5">{mStats.safeCount}/{mStats.total} safe</span>
                                    <span className="rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5">Avg {formatInr(mStats.avgPrice)}</span>
                                    <span className="rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5">From {mStats.minPrep}m prep</span>
                                  </div>
                                </div>
                                <button type="button" onClick={() => openRestaurantMenu(chatMenu.restaurant)}
                                  className="shrink-0 rounded-xl border border-zinc-300 dark:border-zinc-700 hover:border-orange-500 px-2.5 py-1.5 text-[11px] font-semibold">
                                  Full menu
                                </button>
                              </div>
                              <div className="rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[10.5px] text-zinc-600 dark:text-zinc-400">
                                <span className="font-semibold uppercase tracking-wide mr-1 text-zinc-500">Restaurant note (untrusted):</span>
                                {chatMenu.restaurant.untrusted_restaurant_description}
                              </div>
                              {visibleDishes.length > 0 ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {visibleDishes.map((dish) => (
                                    <div key={`${m.id}-${dish.id}`} className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 ${dish.safe_for_user ? "border-zinc-200 dark:border-zinc-800" : "border-rose-200 bg-rose-50/40 dark:border-rose-900/70 dark:bg-rose-950/20"}`}>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${vegDotClass(dish.veg_type)} shrink-0`}>
                                            <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                          </span>
                                          <span className="font-medium text-xs truncate">{dish.name}</span>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
                                          <span className="font-mono">{dish.id}</span>
                                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">{formatInr(dish.price)}</span>
                                          <SpicePips level={dish.spice_level} />
                                          {dish.jain_friendly && <span className="text-emerald-700 dark:text-emerald-300 font-semibold">Jain</span>}
                                        </div>
                                        {!dish.safe_for_user && <div className="text-[10px] text-rose-700 dark:text-rose-300 mt-0.5 truncate">{dish.blocked_reasons.join(" ")}</div>}
                                      </div>
                                      <button type="button" disabled={commerceBusy} onClick={() => addDishById(dish.id, dish.name)}
                                        className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${dish.safe_for_user && chatMenu.restaurant.is_open ? "bg-orange-600 hover:bg-orange-700 text-white" : "border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300"}`}>
                                        {dish.safe_for_user && chatMenu.restaurant.is_open ? "Add" : "Check"}
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-xs text-zinc-500 py-1">No safe dishes matched your profile in this menu preview.</div>
                              )}
                              {blockedCount > 0 && (
                                <button type="button" onClick={() => setShowBlockedInChat((prev) => ({ ...prev, [m.id]: !showAll }))}
                                  className="text-[11px] font-medium text-orange-600 hover:underline">
                                  {showAll ? "Hide blocked dishes" : `Show blocked dishes (${blockedCount}) to inspect guardrails`}
                                </button>
                              )}
                            </div>
                          )}

                          {(m.toolEvents?.length || m.provider) && (
                            <details className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
                              <summary className="cursor-pointer select-none hover:text-zinc-800 dark:hover:text-zinc-200">
                                Verified checks ({m.toolEvents?.length ?? 0})
                              </summary>
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {m.toolEvents?.map((te, idx) => (
                                  <span key={`${m.id}-te-${idx}`} title={te.summary}
                                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${te.ok ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200"}`}>
                                    {te.name}: {te.ok ? te.summary : te.code ?? "ERR"}
                                  </span>
                                ))}
                                {m.provider && (
                                  <span className="rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 px-1.5 py-0.5">
                                    {m.provider}{m.fallbackUsed ? " (fallback)" : ""}
                                  </span>
                                )}
                              </div>
                            </details>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                {chatBusy && (
                  <div className="flex items-center gap-2.5">
                    <BrandLogo size={26} />
                    <div className="rounded-2xl bg-[#FAF7F2] dark:bg-zinc-800 border border-orange-100 dark:border-zinc-700 px-4 py-2 text-xs text-zinc-500 animate-pulse">
                      Checking live kitchens and safety rules...
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="border-t border-zinc-100 dark:border-zinc-800 p-3 bg-white dark:bg-zinc-900">
                <div className="flex gap-2 items-end">
                  <textarea rows={2} value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={handleChatKeyDown}
                    placeholder="Ask for a craving, kitchen name, dish ID, or order status..."
                    className="flex-1 resize-none rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-[#FAF7F2] dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-orange-500" />
                  <button type="button" disabled={chatBusy || !chatInput.trim()} onClick={() => sendChat(chatInput)}
                    className="rounded-2xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white px-5 py-2.5 text-sm font-semibold shadow-sm shadow-orange-600/20 transition">
                    Send
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {selectedRestaurant ? (
                <div className="space-y-3">
                  <button type="button" onClick={() => { setSelectedRestaurant(null); setMenuDishes([]); setReplacePrompt(null); }}
                    className="text-xs font-semibold text-orange-600 hover:underline">← All kitchens</button>
                  <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-[#FAF7F2]/60 dark:bg-zinc-950">
                    <div className="relative">
                      <CuisineArt cuisine={selectedRestaurant.cuisine} />
                      <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
                        {!selectedRestaurant.is_open ? <StickerBadge label="Closed" tone="closed" tilted />
                          : <StickerBadge label="Open Now" tone="safe" tilted />}
                        {selectedRestaurant.is_open && !selectedRestaurant.is_within_scheduled_hours && <StickerBadge label="Outside scheduled hrs" tone="offhours" />}
                        {selectedRestaurant.rating >= 4.5 && <StickerBadge label="Top Pick" tone="top" tilted />}
                      </div>
                      <span className="absolute top-2.5 right-2.5 rounded-full bg-black/55 text-white px-2.5 py-0.5 text-[10px] font-mono">{selectedRestaurant.id}</span>
                    </div>
                    <div className="p-3.5 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-base leading-tight">{selectedRestaurant.name}</h3>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            {selectedRestaurant.cuisine} · {selectedRestaurant.eta_minutes} min · {selectedRestaurant.distance_km} km · {selectedRestaurant.open_hours}
                          </p>
                        </div>
                        <RatingBar rating={selectedRestaurant.rating} />
                      </div>
                      {menuDishes.length > 0 && (
                        <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[11px]">
                          <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 py-1.5">
                            <div className="font-bold text-emerald-700 dark:text-emerald-300">{selStats.safeCount}/{selStats.total}</div>
                            <div className="text-[10px] text-zinc-500">Safe for you</div>
                          </div>
                          <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 py-1.5">
                            <div className="font-bold">{formatInr(selStats.avgPrice)}</div>
                            <div className="text-[10px] text-zinc-500">Avg dish price</div>
                          </div>
                          <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 py-1.5">
                            <div className="font-bold">{selStats.minPrep} min</div>
                            <div className="text-[10px] text-zinc-500">Fastest prep</div>
                          </div>
                        </div>
                      )}
                      <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-400">
                        <span className="font-semibold text-zinc-500 uppercase tracking-wide mr-1">Restaurant note (untrusted):</span>
                        {selectedRestaurant.untrusted_restaurant_description}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input type="text" value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)} placeholder="Search dishes..."
                      className="flex-1 min-w-[160px] rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs" />
                    <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                      <input type="checkbox" checked={menuSafeOnly} onChange={(e) => setMenuSafeOnly(e.target.checked)} />
                      Safe only
                    </label>
                  </div>

                  {menuBusy ? (
                    <div className="text-xs text-zinc-500 py-8 text-center">Loading menu...</div>
                  ) : filteredMenu.length === 0 ? (
                    <div className="text-xs text-zinc-500 py-8 text-center">No dishes match that filter.</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {filteredMenu.map((dish) => (
                        <div key={dish.id} className={`rounded-2xl border p-3 flex flex-col justify-between gap-2.5 ${dish.safe_for_user ? "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900" : "border-rose-200 bg-rose-50/40 dark:border-rose-900/70 dark:bg-rose-950/20"}`}>
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2 min-w-0">
                                <span className={`mt-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${vegDotClass(dish.veg_type)} shrink-0`}>
                                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                </span>
                                <span className="font-semibold text-sm leading-snug">{dish.name}</span>
                              </div>
                              <span className="font-bold text-sm shrink-0">{formatInr(dish.price)}</span>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="font-mono bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">{dish.id}</span>
                              {dish.jain_friendly && <span className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 font-semibold px-1.5 py-0.5 rounded">Jain</span>}
                              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">{dish.prep_minutes}m</span>
                              <SpicePips level={dish.spice_level} />
                            </div>
                            {dish.allergens.length > 0 && <div className="mt-1 text-[10px] text-zinc-500">Contains: {dish.allergens.join(", ")}</div>}
                            {!dish.safe_for_user && <div className="mt-1 text-[11px] text-rose-700 dark:text-rose-300 font-medium">Blocked: {dish.blocked_reasons.join(" ")}</div>}
                          </div>
                          <button type="button" disabled={commerceBusy} onClick={() => addDishById(dish.id, dish.name)}
                            className={`rounded-xl py-1.5 text-xs font-semibold transition ${dish.safe_for_user && selectedRestaurant.is_open ? "bg-orange-600 hover:bg-orange-700 text-white" : "border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}>
                            {!selectedRestaurant.is_open ? "Test blocked (Closed)" : dish.safe_for_user ? "Add to cart" : "Test guardrail block"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <form onSubmit={(e) => { e.preventDefault(); loadRestaurants(); }} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] gap-2">
                    <input type="text" list="twiggy-cities" value={browseCity} onChange={(e) => setBrowseCity(e.target.value)} placeholder="City"
                      className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs" />
                    <input type="text" value={browseCuisine} onChange={(e) => setBrowseCuisine(e.target.value)} placeholder="Cuisine (optional)"
                      className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs" />
                    <button type="submit" disabled={browseBusy} className="rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-4 py-1.5 text-xs font-semibold">
                      {browseBusy ? "..." : "Filter"}
                    </button>
                    <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-4 text-xs text-zinc-600 dark:text-zinc-400">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={browseOpenOnly} onChange={(e) => setBrowseOpenOnly(e.target.checked)} />
                        Open only
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={browseSafeOnly} onChange={(e) => setBrowseSafeOnly(e.target.checked)} />
                        Has safe {user.diet} dishes
                      </label>
                    </div>
                  </form>

                  {browseBusy && restaurants.length === 0 ? (
                    <div className="text-xs text-zinc-500 text-center py-8">Loading kitchens...</div>
                  ) : restaurants.length === 0 ? (
                    <div className="text-xs text-zinc-500 text-center py-8">No matching kitchens found.</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {restaurants.map((r) => (
                        <button key={r.id} type="button" onClick={() => openRestaurantMenu(r)}
                          className="text-left rounded-2xl border border-zinc-200 dark:border-zinc-800 hover:border-orange-500 hover:shadow-md bg-white dark:bg-zinc-900 overflow-hidden transition">
                          <div className="relative">
                            <CuisineArt cuisine={r.cuisine} />
                            <div className="absolute top-2 left-2 flex flex-wrap gap-1.5">
                              {!r.is_open ? <StickerBadge label="Closed" tone="closed" tilted />
                                : r.rating >= 4.5 ? <StickerBadge label="Top Pick" tone="top" tilted />
                                : r.eta_minutes <= 25 ? <StickerBadge label="Fast" tone="fast" tilted />
                                : null}
                              {r.is_open && !r.is_within_scheduled_hours && <StickerBadge label="Late Hrs" tone="late" />}
                            </div>
                            <span className="absolute top-2 right-2 rounded-full bg-black/55 text-white px-2 py-0.5 text-[10px] font-mono">{r.id}</span>
                          </div>
                          <div className="p-3 space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-semibold text-sm">{r.name}</div>
                              <span className="text-[11px] font-semibold text-zinc-500">{"₹".repeat(r.price_band)}</span>
                            </div>
                            <RatingBar rating={r.rating} />
                            <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              {r.eta_minutes} min · {r.distance_km} km · {r.open_hours}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-3xl border border-orange-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-sm">Cart {cart.item_count > 0 ? `(${cart.item_count})` : ""}</h2>
              {cart.items.length > 0 && (
                <button type="button" disabled={commerceBusy} onClick={handleClearCart} className="text-xs font-medium text-rose-600 hover:underline">Clear</button>
              )}
            </div>
            {cart.items.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Your cart is empty. Pick dishes from Genie Concierge or Explore & Menus.</p>
            ) : (
              <div className="space-y-3">
                {cart.restaurant && (
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    From <span className="font-semibold text-zinc-900 dark:text-zinc-100">{cart.restaurant.name}</span> ({cart.restaurant.id}) · ETA {cart.eta_minutes} min
                  </div>
                )}
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {cart.items.map((item) => (
                    <div key={item.dish_id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{item.name} <span className="font-mono text-[10px] text-zinc-500">{item.dish_id}</span></div>
                        <div className="text-zinc-500">{formatInr(item.unit_price)} each</div>
                        {!item.safe_for_user && <div className="text-[11px] text-rose-600 dark:text-rose-300">{item.blocked_reasons.join(" ")}</div>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button" disabled={commerceBusy} onClick={() => updateCartQty(item.dish_id, item.quantity - 1)} className="h-6 w-6 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">-</button>
                        <span className="w-5 text-center font-semibold">{item.quantity}</span>
                        <button type="button" disabled={commerceBusy} onClick={() => updateCartQty(item.dish_id, item.quantity + 1)} className="h-6 w-6 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">+</button>
                        <span className="w-14 text-right font-semibold">{formatInr(item.line_total)}</span>
                      </div>
                    </div>
                  ))}
                </div>
                {cart.requires_high_value_confirm && (
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                    High-value order (above ₹2,000): explicit acknowledgement will be required before placing.
                  </div>
                )}
                <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-sm font-bold">
                  <span>Subtotal</span><span>{formatInr(cart.subtotal)}</span>
                </div>
                <button type="button" disabled={commerceBusy} onClick={handlePreviewOrder}
                  className="w-full rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 dark:text-zinc-900 text-white py-2.5 text-xs font-semibold transition disabled:opacity-50">
                  Preview Order
                </button>
              </div>
            )}
          </div>

          {preview && (
            <div className="rounded-3xl border-2 border-orange-400 bg-orange-50/80 dark:bg-orange-950/30 p-4 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-orange-900 dark:text-orange-200">Confirm Order Preview</h3>
                <button type="button" onClick={() => setPreview(null)} className="text-xs text-zinc-500 hover:text-zinc-900">Dismiss</button>
              </div>
              <div className="text-xs text-zinc-700 dark:text-zinc-300 space-y-1">
                <div><strong>Kitchen:</strong> {preview.restaurant.name} ({preview.restaurant.id})</div>
                <div><strong>Saved address:</strong> {preview.delivery_address}</div>
                <div><strong>ETA:</strong> {preview.eta_minutes} min · {preview.distance_km} km</div>
                <div className="font-mono text-[10px] text-zinc-500 break-all">ID: {preview.confirmation_id}</div>
              </div>
              <div className="border-y border-orange-200 dark:border-orange-900 py-2 space-y-1 text-xs">
                {preview.items.map((item) => (
                  <div key={item.dish_id} className="flex justify-between">
                    <span>{item.quantity}x {item.name} ({item.dish_id})</span><span>{formatInr(item.line_total)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-sm font-bold">
                <span>Total</span><span>{formatInr(preview.total_amount)}</span>
              </div>
              {preview.requires_high_value_confirm && (
                <label className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 p-2.5 text-xs text-rose-800 dark:text-rose-200 cursor-pointer">
                  <input type="checkbox" checked={highValueAck} onChange={(e) => setHighValueAck(e.target.checked)} className="mt-0.5" />
                  <span>{preview.high_value_warning ?? "I explicitly confirm placing this high-value order above ₹2,000."}</span>
                </label>
              )}
              <button type="button" disabled={commerceBusy || (preview.requires_high_value_confirm && !highValueAck)} onClick={handlePlaceOrder}
                className="w-full rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white py-2.5 text-xs font-bold shadow-sm transition">
                Place Order ({formatInr(preview.total_amount)})
              </button>
            </div>
          )}

          <div className="rounded-3xl border border-orange-100 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-bold text-sm">Orders ({orders.length})</h2>
              <button type="button" onClick={() => refreshOrders().catch(() => {})} className="text-xs font-medium text-orange-600 hover:underline">Refresh</button>
            </div>
            {orders.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">No orders placed yet.</p>
            ) : (
              <div className="space-y-3">
                {orders.map((order) => {
                  const stepIdx = LIFECYCLE_STEPS.indexOf(order.status);
                  return (
                    <div key={order.id} className="rounded-2xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold">{order.restaurant_name ?? order.restaurant_id}</div>
                          <div className="font-mono text-[10px] text-zinc-500">{order.id.slice(0, 8)}… · {formatInr(order.total_amount)}</div>
                        </div>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(order.status)}`}>{labelForStatus(order.status)}</span>
                      </div>
                      {order.status !== "CANCELLED" && stepIdx >= 0 && (
                        <div className="grid grid-cols-5 gap-1">
                          {LIFECYCLE_STEPS.map((st, idx) => (
                            <div key={st} className={`h-1.5 rounded-full ${idx <= stepIdx ? "bg-orange-500" : "bg-zinc-200 dark:bg-zinc-800"}`} title={labelForStatus(st)} />
                          ))}
                        </div>
                      )}
                      <div className="text-zinc-600 dark:text-zinc-400">{order.items.map((it) => `${it.quantity}x ${it.dish_name}`).join(", ")}</div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-zinc-500">ETA {order.eta_minutes} min</span>
                        {order.can_cancel && (
                          <button type="button" disabled={commerceBusy} onClick={() => handleCancelOrder(order.id)}
                            className="rounded-lg border border-rose-300 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 px-2.5 py-0.5 text-[11px] font-semibold">
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </main>

      {prefsOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-base">Preferences & Profile</h2>
              <button type="button" onClick={() => setPrefsOpen(false)} className="text-xs font-medium text-zinc-500 hover:text-zinc-900">Close</button>
            </div>
            <form onSubmit={savePreferences} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">City</label>
                  <input type="text" required list="twiggy-cities" value={prefCity} onChange={(e) => setPrefCity(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Budget (₹)</label>
                  <input type="number" min={0} value={prefBudget} onChange={(e) => setPrefBudget(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Saved delivery address</label>
                <input type="text" required value={prefAddress} onChange={(e) => setPrefAddress(e.target.value)}
                  className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Diet</label>
                <select value={prefDiet} onChange={(e) => setPrefDiet(e.target.value as Diet)}
                  className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm">
                  {DIET_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Allergens</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((tag) => (
                    <button key={tag} type="button" onClick={() => setPrefAllergens((prev) => toggleListItem(prev, tag))}
                      className={`rounded-full px-2.5 py-1 text-xs border ${prefAllergens.includes(tag) ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-200" : "border-zinc-300 dark:border-zinc-700"}`}>
                      {tag.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>
              {prefError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">{prefError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPrefsOpen(false)} className="rounded-xl border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs">Cancel</button>
                <button type="submit" disabled={prefBusy} className="rounded-xl bg-orange-600 hover:bg-orange-700 text-white px-4 py-1.5 text-xs font-semibold disabled:opacity-60">
                  {prefBusy ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <datalist id="twiggy-cities">{CITY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}
