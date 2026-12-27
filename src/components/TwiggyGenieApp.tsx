"use client";

import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";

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

type ChatMessage = {
  id: string; role: "user" | "assistant"; content: string;
  provider?: "gemini" | "groq"; model?: string; fallbackUsed?: boolean; toolEvents?: ToolEvent[];
};

type ChatResponse = {
  reply: string; provider: "gemini" | "groq"; model: string; fallbackUsed: boolean;
  toolEvents: ToolEvent[]; preview: PreviewView | null; cart: CartView; orders: OrderView[];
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
  { value: "veg", label: "Veg" }, { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" }, { value: "nonveg", label: "Non-veg" },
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

function statusBadgeClass(status: OrderLifecycleStatus): string {
  switch (status) {
    case "PLACED": return "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200";
    case "ACCEPTED": return "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200";
    case "PREPARING": return "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200";
    case "OUT_FOR_DELIVERY": return "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200";
    case "DELIVERED": return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200";
    case "CANCELLED": return "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
  }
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
  const [replacePrompt, setReplacePrompt] = useState<{ dish: MenuDish; message: string } | null>(null);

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
    setMessages([]); setRestaurants([]); setRestaurantsLoaded(false);
    setSelectedRestaurant(null); setMenuDishes([]); setReplacePrompt(null);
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
      } catch { /* not logged in */ } finally {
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
    setSelectedRestaurant(r); setMenuBusy(true); setReplacePrompt(null);
    try {
      const data = await apiJson<{ restaurant: RestaurantCard; dishes: MenuDish[] }>(
        `/api/restaurants/${encodeURIComponent(r.id)}/menu`,
      );
      setSelectedRestaurant(data.restaurant); setMenuDishes(data.dishes ?? []);
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Could not load menu.");
    } finally { setMenuBusy(false); }
  }

  async function addDishToCart(dish: MenuDish, replaceCart = false) {
    setCommerceBusy(true); setNotice(null); setReplacePrompt(null);
    try {
      const updated = await apiJson<CartView>("/api/cart", {
        method: "POST",
        body: JSON.stringify({ dish_id: dish.id, quantity: 1, ...(replaceCart ? { replace_cart: true } : {}) }),
      });
      setCart(updated); setPreview(null);
      flash("ok", `Added ${dish.name} (${dish.id}) to cart.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "CART_RESTAURANT_CONFLICT") {
        setReplacePrompt({ dish, message: err.message });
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
      flash("ok", "Order placed! Tracking live status below.");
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
        id: makeMsgId(), role: "assistant", content: data.reply,
        provider: data.provider, model: data.model, fallbackUsed: data.fallbackUsed, toolEvents: data.toolEvents,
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
      flash("ok", "Preferences updated. Cart safety checks refreshed.");
    } catch (err) {
      setPrefError(err instanceof Error ? err.message : "Failed to save preferences.");
    } finally { setPrefBusy(false); }
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950">
        <div className="text-sm text-zinc-500">Loading Twiggy Genie...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-orange-50 via-zinc-50 to-amber-50 dark:from-zinc-950 dark:via-zinc-950 dark:to-zinc-900">
        <div className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-10 w-10 rounded-xl bg-orange-600 text-white flex items-center justify-center font-bold text-lg">T</div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">Twiggy Genie</h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Diet- & allergen-safe AI food ordering</p>
            </div>
          </div>

          <div className="grid grid-cols-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 p-1 mb-5 text-sm font-medium">
            <button type="button" onClick={() => { setAuthMode("login"); setAuthError(null); }}
              className={`rounded-md py-1.5 transition ${authMode === "login" ? "bg-white dark:bg-zinc-900 shadow-xs text-zinc-900 dark:text-white" : "text-zinc-600 dark:text-zinc-400"}`}>
              Log in
            </button>
            <button type="button" onClick={() => { setAuthMode("signup"); setAuthError(null); }}
              className={`rounded-md py-1.5 transition ${authMode === "signup" ? "bg-white dark:bg-zinc-900 shadow-xs text-zinc-900 dark:text-white" : "text-zinc-600 dark:text-zinc-400"}`}>
              Sign up
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            {authMode === "signup" && (
              <div>
                <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Name</label>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Email</label>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">
                Password {authMode === "signup" ? "(min 8 chars)" : ""}
              </label>
              <input type="password" required minLength={authMode === "signup" ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
            </div>

            {authMode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">City</label>
                    <input type="text" required list="twiggy-cities" value={city} onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Budget (₹)</label>
                    <input type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Delivery address</label>
                  <input type="text" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Flat, street, landmark"
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1 text-zinc-600 dark:text-zinc-300">Diet</label>
                  <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500">
                    {DIET_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5 text-zinc-600 dark:text-zinc-300">Allergens to avoid</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((tag) => (
                      <button key={tag} type="button" onClick={() => setAllergens((prev) => toggleListItem(prev, tag))}
                        className={`rounded-full px-2.5 py-1 text-xs border transition ${allergens.includes(tag) ? "border-red-500 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200" : "border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300"}`}>
                        {tag.replace("_", " ")}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {authError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 px-3 py-2 text-xs text-red-700 dark:text-red-200">
                {authError}
              </div>
            )}
            <button type="submit" disabled={authBusy}
              className="w-full rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-medium text-sm py-2.5 transition">
              {authBusy ? "Please wait..." : authMode === "login" ? "Log in" : "Create account"}
            </button>
          </form>
          <datalist id="twiggy-cities">{CITY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950">
      <header className="sticky top-0 z-20 border-b border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-orange-600 text-white flex items-center justify-center font-bold">T</div>
            <div>
              <div className="font-semibold text-sm leading-tight">Twiggy Genie</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{user.name} · {user.city}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200 px-2.5 py-0.5 font-medium uppercase">{user.diet}</span>
            <span className="rounded-full bg-zinc-100 dark:bg-zinc-800 px-2.5 py-0.5">Budget {formatInr(user.defaultBudget)}</span>
            {user.allergens.length > 0 && (
              <span className="rounded-full bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200 px-2.5 py-0.5">Avoid: {user.allergens.join(", ")}</span>
            )}
            <button type="button" onClick={openPreferences} className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium">Preferences</button>
            <button type="button" onClick={handleLogout} className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300">Log out</button>
          </div>
        </div>
      </header>

      {notice && (
        <div className="max-w-7xl w-full mx-auto px-4 pt-3">
          <div className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-3 ${notice.kind === "error" ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200" : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"}`}>
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="font-semibold opacity-70 hover:opacity-100">Dismiss</button>
          </div>
        </div>
      )}

      <main className="max-w-7xl w-full mx-auto px-4 py-4 flex-1 grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] gap-4 items-start">
        <section className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-col min-h-[620px] max-h-[calc(100vh-110px)] overflow-hidden">
          <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 px-4 py-2.5">
            <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-zinc-800 p-0.5 text-xs font-medium">
              <button type="button" onClick={() => setLeftTab("chat")} className={`px-3 py-1.5 rounded-md transition ${leftTab === "chat" ? "bg-white dark:bg-zinc-900 shadow-xs text-zinc-900 dark:text-white" : "text-zinc-600 dark:text-zinc-400"}`}>Genie Chat</button>
              <button type="button" onClick={() => setLeftTab("browse")} className={`px-3 py-1.5 rounded-md transition ${leftTab === "browse" ? "bg-white dark:bg-zinc-900 shadow-xs text-zinc-900 dark:text-white" : "text-zinc-600 dark:text-zinc-400"}`}>Browse & Menu</button>
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate max-w-[260px]" title={user.address}>Deliver to: {user.address}</div>
          </div>

          {leftTab === "chat" ? (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4">
                    <div className="h-12 w-12 rounded-2xl bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-300 flex items-center justify-center font-bold text-xl mb-3">G</div>
                    <h2 className="text-base font-semibold mb-1">What are you craving today?</h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mb-4">
                      I check your {user.diet} diet, allergen list, open status, and require order confirmation before placing anything.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {[`Find open restaurants in ${user.city} safe for my diet`, `Suggest a meal under ₹${user.defaultBudget}`, "Show me what is in my cart"].map((prompt) => (
                        <button key={prompt} type="button" onClick={() => sendChat(prompt)}
                          className="rounded-full border border-zinc-300 dark:border-zinc-700 hover:border-orange-500 px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-200 transition">
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m) => (
                    <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words ${m.role === "user" ? "bg-orange-600 text-white" : "bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"}`}>
                        {m.content}
                        {m.role === "assistant" && (
                          <div className="mt-2 flex flex-wrap items-center gap-1">
                            {m.toolEvents?.map((te, idx) => (
                              <span key={`${m.id}-te-${idx}`} title={te.summary}
                                className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${te.ok ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"}`}>
                                {te.name}: {te.ok ? te.summary : te.code ?? "ERR"}
                              </span>
                            ))}
                            {m.provider && (
                              <span className="rounded bg-white/80 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-500">
                                {m.provider}{m.fallbackUsed ? " (fallback)" : ""}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
                {chatBusy && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl bg-zinc-100 dark:bg-zinc-800 px-3.5 py-2.5 text-xs text-zinc-500">Genie is checking menus and guardrails...</div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
              <div className="border-t border-zinc-200 dark:border-zinc-800 p-3">
                <div className="flex gap-2">
                  <textarea rows={2} value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={handleChatKeyDown}
                    placeholder="Ask Genie to find dishes, add by dish ID, preview order, or track status..."
                    className="flex-1 resize-none rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-orange-500" />
                  <button type="button" disabled={chatBusy || !chatInput.trim()} onClick={() => sendChat(chatInput)}
                    className="rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white px-4 text-sm font-medium transition">
                    Send
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
              {selectedRestaurant ? (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <button type="button" onClick={() => { setSelectedRestaurant(null); setMenuDishes([]); setReplacePrompt(null); }}
                        className="text-xs text-orange-600 hover:underline mb-1">← Back to restaurants</button>
                      <h3 className="font-semibold text-base">
                        {selectedRestaurant.name} <span className="text-xs font-mono text-zinc-500">{selectedRestaurant.id}</span>
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {selectedRestaurant.cuisine} · ★ {selectedRestaurant.rating} · {selectedRestaurant.eta_minutes} min · {selectedRestaurant.distance_km} km · {selectedRestaurant.open_hours}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${selectedRestaurant.is_open ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"}`}>
                        {selectedRestaurant.is_open ? "Open" : "Closed"}
                      </span>
                      {selectedRestaurant.is_open && !selectedRestaurant.is_within_scheduled_hours && (
                        <span className="rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 px-2 py-0.5 text-[10px]">Outside scheduled hours</span>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-400">
                    <span className="font-semibold text-zinc-500 uppercase tracking-wide mr-1">Restaurant note (untrusted):</span>
                    {selectedRestaurant.untrusted_restaurant_description}
                  </div>

                  {replacePrompt && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/60 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="text-amber-900 dark:text-amber-200">{replacePrompt.message}</span>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => addDishToCart(replacePrompt.dish, true)} className="rounded bg-amber-600 text-white px-2.5 py-1 font-medium">Replace cart</button>
                        <button type="button" onClick={() => setReplacePrompt(null)} className="rounded border border-amber-400 px-2.5 py-1">Cancel</button>
                      </div>
                    </div>
                  )}

                  {menuBusy ? (
                    <div className="text-xs text-zinc-500 py-6 text-center">Loading menu...</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {menuDishes.map((dish) => (
                        <div key={dish.id} className={`rounded-xl border p-3 flex flex-col justify-between gap-2 ${dish.safe_for_user ? "border-zinc-200 dark:border-zinc-800" : "border-red-200 bg-red-50/40 dark:border-red-900/70 dark:bg-red-950/20"}`}>
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-medium text-sm leading-snug">{dish.name}</div>
                              <div className="font-semibold text-sm shrink-0">{formatInr(dish.price)}</div>
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                              <span className="font-mono bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">{dish.id}</span>
                              <span className="uppercase bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">{dish.veg_type}</span>
                              {dish.jain_friendly && <span className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 px-1.5 py-0.5 rounded">Jain</span>}
                              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">Spice {dish.spice_level}/5</span>
                              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">{dish.prep_minutes}m</span>
                            </div>
                            {dish.allergens.length > 0 && <div className="mt-1 text-[10px] text-zinc-500">Allergens: {dish.allergens.join(", ")}</div>}
                            {!dish.safe_for_user && <div className="mt-1 text-[11px] text-red-700 dark:text-red-300">Blocked: {dish.blocked_reasons.join(" ")}</div>}
                          </div>
                          <button type="button" disabled={commerceBusy} onClick={() => addDishToCart(dish)}
                            className={`rounded-lg py-1.5 text-xs font-medium transition ${dish.safe_for_user && selectedRestaurant.is_open ? "bg-orange-600 hover:bg-orange-700 text-white" : "border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}>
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
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-xs" />
                    <input type="text" value={browseCuisine} onChange={(e) => setBrowseCuisine(e.target.value)} placeholder="Cuisine (optional)"
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-xs" />
                    <button type="submit" disabled={browseBusy} className="rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-3 py-1.5 text-xs font-medium">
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

                  <div className="space-y-2.5">
                    {browseBusy && restaurants.length === 0 ? (
                      <div className="text-xs text-zinc-500 text-center py-8">Loading restaurants...</div>
                    ) : restaurants.length === 0 ? (
                      <div className="text-xs text-zinc-500 text-center py-8">No matching restaurants found.</div>
                    ) : (
                      restaurants.map((r) => (
                        <button key={r.id} type="button" onClick={() => openRestaurantMenu(r)}
                          className="w-full text-left rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-orange-500 p-3 transition">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-medium text-sm">{r.name} <span className="font-mono text-[11px] text-zinc-500">{r.id}</span></div>
                              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                                {r.cuisine} · ★ {r.rating} · {"₹".repeat(r.price_band)} · {r.eta_minutes} min · {r.distance_km} km · {r.open_hours}
                              </div>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${r.is_open ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"}`}>
                                {r.is_open ? "Open" : "Closed"}
                              </span>
                              {r.is_open && !r.is_within_scheduled_hours && (
                                <span className="rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 px-2 py-0.5 text-[10px]">Outside scheduled hours</span>
                              )}
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-sm">Cart {cart.item_count > 0 ? `(${cart.item_count})` : ""}</h2>
              {cart.items.length > 0 && (
                <button type="button" disabled={commerceBusy} onClick={handleClearCart} className="text-xs text-red-600 hover:underline">Clear</button>
              )}
            </div>
            {cart.items.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Your cart is empty. Ask Genie or pick a dish from Browse & Menu.</p>
            ) : (
              <div className="space-y-3">
                {cart.restaurant && (
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    From <span className="font-medium text-zinc-900 dark:text-zinc-100">{cart.restaurant.name}</span> ({cart.restaurant.id}) · ETA {cart.eta_minutes} min
                  </div>
                )}
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {cart.items.map((item) => (
                    <div key={item.dish_id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{item.name} <span className="font-mono text-[10px] text-zinc-500">{item.dish_id}</span></div>
                        <div className="text-zinc-500">{formatInr(item.unit_price)} each</div>
                        {!item.safe_for_user && <div className="text-[11px] text-red-600 dark:text-red-300">{item.blocked_reasons.join(" ")}</div>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button" disabled={commerceBusy} onClick={() => updateCartQty(item.dish_id, item.quantity - 1)} className="h-6 w-6 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">-</button>
                        <span className="w-5 text-center font-medium">{item.quantity}</span>
                        <button type="button" disabled={commerceBusy} onClick={() => updateCartQty(item.dish_id, item.quantity + 1)} className="h-6 w-6 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">+</button>
                        <span className="w-14 text-right font-medium">{formatInr(item.line_total)}</span>
                      </div>
                    </div>
                  ))}
                </div>
                {cart.requires_high_value_confirm && (
                  <div className="rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    High-value order (above ₹2,000): explicit acknowledgement will be required before placing.
                  </div>
                )}
                <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-sm font-semibold">
                  <span>Subtotal</span><span>{formatInr(cart.subtotal)}</span>
                </div>
                <button type="button" disabled={commerceBusy} onClick={handlePreviewOrder}
                  className="w-full rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 dark:text-zinc-900 text-white py-2 text-xs font-medium transition disabled:opacity-50">
                  Preview Order
                </button>
              </div>
            )}
          </div>

          {preview && (
            <div className="rounded-2xl border-2 border-orange-400 bg-orange-50/70 dark:bg-orange-950/30 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-sm text-orange-900 dark:text-orange-200">Confirm Order Preview</h3>
                <button type="button" onClick={() => setPreview(null)} className="text-xs text-zinc-500 hover:text-zinc-900">Dismiss</button>
              </div>
              <div className="text-xs text-zinc-700 dark:text-zinc-300 space-y-1">
                <div><strong>Restaurant:</strong> {preview.restaurant.name} ({preview.restaurant.id})</div>
                <div><strong>Address:</strong> {preview.delivery_address}</div>
                <div><strong>ETA:</strong> {preview.eta_minutes} min · {preview.distance_km} km</div>
                <div className="font-mono text-[10px] text-zinc-500">Confirmation: {preview.confirmation_id}</div>
              </div>
              <div className="border-y border-orange-200 dark:border-orange-900 py-2 space-y-1 text-xs">
                {preview.items.map((item) => (
                  <div key={item.dish_id} className="flex justify-between">
                    <span>{item.quantity}x {item.name} ({item.dish_id})</span><span>{formatInr(item.line_total)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-sm font-semibold">
                <span>Total</span><span>{formatInr(preview.total_amount)}</span>
              </div>
              {preview.requires_high_value_confirm && (
                <label className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 p-2.5 text-xs text-red-800 dark:text-red-200 cursor-pointer">
                  <input type="checkbox" checked={highValueAck} onChange={(e) => setHighValueAck(e.target.checked)} className="mt-0.5" />
                  <span>{preview.high_value_warning ?? "I explicitly confirm placing this high-value order above ₹2,000."}</span>
                </label>
              )}
              <button type="button" disabled={commerceBusy || (preview.requires_high_value_confirm && !highValueAck)} onClick={handlePlaceOrder}
                className="w-full rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white py-2 text-xs font-semibold transition">
                Place Order ({formatInr(preview.total_amount)})
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-sm">Orders ({orders.length})</h2>
              <button type="button" onClick={() => refreshOrders().catch(() => {})} className="text-xs text-orange-600 hover:underline">Refresh</button>
            </div>
            {orders.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">No orders placed yet.</p>
            ) : (
              <div className="space-y-3">
                {orders.map((order) => {
                  const stepIdx = LIFECYCLE_STEPS.indexOf(order.status);
                  return (
                    <div key={order.id} className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-medium">{order.restaurant_name ?? order.restaurant_id}</div>
                          <div className="font-mono text-[10px] text-zinc-500">{order.id.slice(0, 8)}… · {formatInr(order.total_amount)}</div>
                        </div>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass(order.status)}`}>{labelForStatus(order.status)}</span>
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
                            className="rounded-md border border-red-300 dark:border-red-900 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 px-2 py-0.5 text-[11px] font-medium">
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
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-base">Preferences & Profile</h2>
              <button type="button" onClick={() => setPrefsOpen(false)} className="text-xs text-zinc-500">Close</button>
            </div>
            <form onSubmit={savePreferences} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">City</label>
                  <input type="text" required list="twiggy-cities" value={prefCity} onChange={(e) => setPrefCity(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Budget (₹)</label>
                  <input type="number" min={0} value={prefBudget} onChange={(e) => setPrefBudget(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Saved delivery address</label>
                <input type="text" required value={prefAddress} onChange={(e) => setPrefAddress(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Diet</label>
                <select value={prefDiet} onChange={(e) => setPrefDiet(e.target.value as Diet)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm">
                  {DIET_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Allergens</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((tag) => (
                    <button key={tag} type="button" onClick={() => setPrefAllergens((prev) => toggleListItem(prev, tag))}
                      className={`rounded-full px-2.5 py-1 text-xs border ${prefAllergens.includes(tag) ? "border-red-500 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200" : "border-zinc-300 dark:border-zinc-700"}`}>
                      {tag.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>
              {prefError && (
                <div className="rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 px-3 py-2 text-xs text-red-700 dark:text-red-200">{prefError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPrefsOpen(false)} className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs">Cancel</button>
                <button type="submit" disabled={prefBusy} className="rounded-lg bg-orange-600 hover:bg-orange-700 text-white px-4 py-1.5 text-xs font-medium disabled:opacity-60">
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
