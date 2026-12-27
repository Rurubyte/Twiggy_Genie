"use client";

import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { getDishImage, getRestaurantHeroImage } from "@/lib/food-images";
import { FoodPhoto, LogoMark, RatingMeter, SafetyTag, SpicePips, VegDot } from "./ObsidianUI";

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

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechCtor = new () => SpeechRecognitionLike;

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
const MCP_TOOLS = [
  { name: "search_restaurants", desc: "Filter kitchens by city, cuisine, diet, rating, price, ETA, open status" },
  { name: "get_menu", desc: "Fetch restaurant dishes with server-side safety flags and untrusted note" },
  { name: "add_to_cart", desc: "Add or update by dish_id with allergen, diet, and closed-kitchen blocks" },
  { name: "view_cart", desc: "Inspect current single-restaurant cart and high-value (> ₹2,000) status" },
  { name: "preview_order", desc: "Lock cart snapshot and issue expiring confirmation_id" },
  { name: "place_order", desc: "Atomically consume confirmation_id; enforces high-value ack" },
  { name: "track_order", desc: "Read simulated lifecycle state for the authenticated user" },
  { name: "cancel_order", desc: "Cancel only when order is still PLACED or ACCEPTED" },
] as const;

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
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?]|$)/g, "$1$2")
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
  const safePct = total > 0 ? Math.round((safeCount / total) * 100) : 0;
  return { total, safeCount, avgPrice, minPrep, safePct };
}

function statusTone(status: OrderLifecycleStatus): "safe" | "danger" | "warn" | "accent" | "neutral" {
  switch (status) {
    case "DELIVERED": return "safe";
    case "CANCELLED": return "danger";
    case "PREPARING": return "warn";
    case "OUT_FOR_DELIVERY": return "accent";
    case "PLACED":
    case "ACCEPTED":
    default: return "neutral";
  }
}

export function TwiggyGenieApp() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [notice, setNotice] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [origin, setOrigin] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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
  const [mobilePane, setMobilePane] = useState<"main" | "rail">("main");
  const [cart, setCart] = useState<CartView>(EMPTY_CART);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [commerceBusy, setCommerceBusy] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [showBlockedInChat, setShowBlockedInChat] = useState<Record<string, boolean>>({});
  const [chatMenuFilter, setChatMenuFilter] = useState<Record<string, "safe" | "under250" | "mild">>({});
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [listening, setListening] = useState(false);

  const [browseCity, setBrowseCity] = useState("");
  const [browseCuisine, setBrowseCuisine] = useState("");
  const [browseMinRating, setBrowseMinRating] = useState("");
  const [browseMaxPrice, setBrowseMaxPrice] = useState("");
  const [browseMaxEta, setBrowseMaxEta] = useState("");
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
  const [mcpOpen, setMcpOpen] = useState(false);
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

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      flash("error", "Clipboard access blocked by browser.");
    }
  }, [flash]);

  const handleSessionReset = useCallback(() => {
    setUser(null); setCart(EMPTY_CART); setOrders([]); setPreview(null); setHighValueAck(false);
    setMessages([]); setShowBlockedInChat({}); setChatMenuFilter({});
    setRestaurants([]); setRestaurantsLoaded(false); setSelectedRestaurant(null);
    setMenuDishes([]); setMenuSearch(""); setReplacePrompt(null); setMcpOpen(false);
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
    setOrigin(window.location.origin);
    const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
    setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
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

  function toggleVoiceInput() {
    if (!speechSupported) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? "";
      if (transcript.trim()) {
        setChatInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript.trim()}` : transcript.trim()));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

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
      if (browseMinRating.trim()) params.set("min_rating", browseMinRating.trim());
      if (browseMaxPrice.trim()) params.set("max_price", browseMaxPrice.trim());
      if (browseMaxEta.trim()) params.set("max_eta_minutes", browseMaxEta.trim());
      if (browseOpenOnly) params.set("is_open", "true");
      if (browseSafeOnly) params.set("diet", user.diet);
      const data = await apiJson<{ restaurants: RestaurantCard[] }>(`/api/restaurants?${params.toString()}`);
      setRestaurants(data.restaurants ?? []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) { handleSessionReset(); return; }
      flash("error", err instanceof Error ? err.message : "Failed to load restaurants.");
    } finally { setRestaurantsLoaded(true); setBrowseBusy(false); }
  }, [browseCity, browseCuisine, browseMaxEta, browseMaxPrice, browseMinRating, browseOpenOnly, browseSafeOnly, flash, handleSessionReset, user]);

  useEffect(() => {
    if (user && leftTab === "browse" && !restaurantsLoaded && !browseBusy) loadRestaurants();
  }, [browseBusy, leftTab, loadRestaurants, restaurantsLoaded, user]);

  async function openRestaurantMenu(r: RestaurantCard) {
    setLeftTab("browse");
    setMobilePane("main");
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
    try {
      setPreview(await apiJson<PreviewView>("/api/orders/preview", { method: "POST" }));
      setMobilePane("rail");
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Could not preview order.");
    } finally { setCommerceBusy(false); }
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
      flash("ok", "Order placed! Live tracking updated in the right rail.");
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
    setLeftTab("chat");
    setMobilePane("main");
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
      flash("ok", "Preferences saved. Cart safety checks updated.");
    } catch (err) {
      setPrefError(err instanceof Error ? err.message : "Failed to save preferences.");
    } finally { setPrefBusy(false); }
  }

  if (booting) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[#0B0B0D]">
        <div className="animate-pulse"><LogoMark size={44} /></div>
        <div className="text-xs font-mono uppercase tracking-widest text-[#71717A]">Loading Twiggy Genie</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen grid grid-cols-1 lg:grid-cols-[1.08fr_1fr] bg-[#0B0B0D]">
        <div className="relative hidden lg:flex flex-col justify-end overflow-hidden border-r border-white/[0.08] bg-[#131316]">
          <FoodPhoto
            src="/images/food/north-indian-jain.webp"
            alt="Paneer makhani with buttered roti and basmati rice"
            label="Obsidian Hospitality"
            className="absolute inset-0 h-full w-full"
            eager
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/45 to-[#0B0B0D]/20" />
          <div className="relative z-10 p-10 max-w-xl space-y-4">
            <div className="flex items-center gap-2.5">
              <LogoMark size={38} />
              <span className="text-lg font-semibold tracking-tight text-[#F4F4F5]">Twiggy Genie</span>
            </div>
            <h1 className="text-4xl font-bold tracking-tight leading-[1.12] text-[#F4F4F5]">
              AI food ordering with code-level allergen & diet guardrails.
            </h1>
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              Every dish is checked against your profile server-side. Real catalog ratings, quarantined restaurant notes, two-step checkout confirmation, and remote MCP tools.
            </p>
            <div className="grid grid-cols-3 gap-3 pt-2 font-mono tabular-nums">
              {[
                { val: "120", lbl: "Kitchens" },
                { val: "3,000", lbl: "Dishes" },
                { val: "8", lbl: "MCP Tools" },
              ].map((stat) => (
                <div key={stat.lbl} className="rounded-xl bg-[#0B0B0D]/75 border border-white/[0.08] px-3.5 py-2.5">
                  <div className="text-lg font-semibold text-[#F4F4F5]">{stat.val}</div>
                  <div className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">{stat.lbl}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#131316] p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <LogoMark size={36} />
                <div>
                  <div className="text-base font-semibold tracking-tight text-[#F4F4F5]">Twiggy Genie</div>
                  <div className="text-xs text-[#A1A1AA]">Sign in to your dining concierge</div>
                </div>
              </div>
              <SafetyTag tone="safe">MCP Live</SafetyTag>
            </div>

            <div className="grid grid-cols-2 rounded-lg bg-[#0B0B0D] border border-white/[0.06] p-1 text-xs font-semibold">
              <button type="button" onClick={() => { setAuthMode("login"); setAuthError(null); }}
                className={`rounded-md py-2 transition ${authMode === "login" ? "bg-[#18181C] text-[#F4F4F5] border border-white/[0.08]" : "text-[#71717A] hover:text-[#A1A1AA]"}`}>
                Log in
              </button>
              <button type="button" onClick={() => { setAuthMode("signup"); setAuthError(null); }}
                className={`rounded-md py-2 transition ${authMode === "signup" ? "bg-[#18181C] text-[#F4F4F5] border border-white/[0.08]" : "text-[#71717A] hover:text-[#A1A1AA]"}`}>
                Create account
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {authMode === "signup" && (
                <div>
                  <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Name</label>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name"
                    className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                </div>
              )}
              <div>
                <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Email</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
                  className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">
                  Password {authMode === "signup" ? "(min 8 characters)" : ""}
                </label>
                <input type="password" required minLength={authMode === "signup" ? 8 : 1} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
                  className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
              </div>

              {authMode === "signup" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">City</label>
                      <input type="text" required list="twiggy-cities" value={city} onChange={(e) => setCity(e.target.value)}
                        className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] outline-none focus:border-[#FF6A00]" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Budget (₹)</label>
                      <input type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)}
                        className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm font-mono tabular-nums text-[#F4F4F5] outline-none focus:border-[#FF6A00]" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Saved delivery address</label>
                    <input type="text" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Flat, street, landmark"
                      className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Diet rule</label>
                    <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)}
                      className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] outline-none focus:border-[#FF6A00]">
                      {DIET_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1.5">Allergens to block</label>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGEN_OPTIONS.map((tag) => (
                        <button key={tag} type="button" onClick={() => setAllergens((prev) => toggleListItem(prev, tag))}
                          className={`rounded-full px-2.5 py-1 text-[11px] border transition ${allergens.includes(tag) ? "border-[#F43F5E]/50 bg-[#2E1018] text-[#FDA4AF]" : "border-[#27272A] bg-[#0B0B0D] text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                          {tag.replace("_", " ")}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {authError && (
                <div className="rounded-lg bg-[#2E1018] border border-[#F43F5E]/35 px-3 py-2 text-xs text-[#FDA4AF]">{authError}</div>
              )}

              <button type="submit" disabled={authBusy}
                className="w-full rounded-lg bg-[#FF6A00] hover:bg-[#FF7E24] disabled:opacity-60 text-[#0B0B0D] font-semibold text-sm py-2.5 transition">
                {authBusy ? "Please wait..." : authMode === "login" ? "Log in" : "Create account"}
              </button>
            </form>
          </div>
        </div>
        <datalist id="twiggy-cities">{CITY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
    );
  }

  const selStats = computeMenuStats(menuDishes);
  const filteredMenu = menuDishes.filter((d) => {
    if (menuSafeOnly && !d.safe_for_user) return false;
    if (menuSearch.trim() && !d.name.toLowerCase().includes(menuSearch.trim().toLowerCase())) return false;
    return true;
  });
  const activeOrders = orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
  const lastOrder = orders.length > 0 ? orders[0] : null;
  const mcpUrl = origin ? `${origin}/mcp` : "https://twiggy-genie-beta-six.vercel.app/mcp";
  const evalTokenUrl = origin ? `${origin}/api/eval/token` : "https://twiggy-genie-beta-six.vercel.app/api/eval/token";
  const evalCurl = `curl -X POST ${evalTokenUrl} -H "Content-Type: application/json" -d '{"diet":"${user.diet}","allergens":${JSON.stringify(user.allergens)},"city":"${user.city}","budget":${user.defaultBudget}}'`;
  const inspectorCmd = `npx @modelcontextprotocol/inspector`;

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0B0D] text-[#F4F4F5]">
      <header className="sticky top-0 z-30 h-[52px] border-b border-white/[0.08] bg-[#0B0B0D]/95">
        <div className="max-w-[1440px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <LogoMark size={30} />
            <span className="font-semibold text-sm tracking-tight whitespace-nowrap">Twiggy Genie</span>
            <span className="hidden sm:inline-block h-3.5 w-px bg-white/[0.12] mx-1" />
            <span className="hidden sm:inline text-xs text-[#A1A1AA] truncate max-w-[200px]" title={user.address}>{user.city}</span>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <button type="button" onClick={openPreferences}
              className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#131316] hover:bg-[#18181C] px-3 py-1 text-xs transition max-w-[240px] sm:max-w-[360px]">
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${user.diet === "jain" || user.diet === "veg" ? "bg-[#10B981]" : "bg-[#F59E0B]"}`} />
              <span className="font-medium capitalize text-[#F4F4F5] truncate">
                {user.diet}
                {user.allergens.length > 0 ? ` · Avoid: ${user.allergens.join(", ")}` : ""}
              </span>
              <span className="font-mono tabular-nums text-[#A1A1AA] shrink-0">{formatInr(user.defaultBudget)}</span>
            </button>
            <button type="button" onClick={() => setMcpOpen(true)}
              className="hidden sm:inline-flex items-center rounded-lg border border-white/[0.1] bg-[#131316] hover:bg-[#18181C] px-2.5 py-1.5 text-xs font-medium text-[#F4F4F5] transition">
              MCP Connect
            </button>
            <button type="button" onClick={handleLogout}
              className="rounded-lg border border-white/[0.08] hover:bg-[#18181C] px-2.5 py-1.5 text-xs text-[#A1A1AA] hover:text-[#F4F4F5] transition">
              Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="lg:hidden px-4 pt-3 flex gap-2">
        <button type="button" onClick={() => setMobilePane("main")}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold border transition ${mobilePane === "main" ? "bg-[#FF6A00] border-[#FF6A00] text-[#0B0B0D]" : "bg-[#131316] border-white/[0.08] text-[#A1A1AA]"}`}>
          Concierge & Menus
        </button>
        <button type="button" onClick={() => setMobilePane("rail")}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold border transition ${mobilePane === "rail" ? "bg-[#FF6A00] border-[#FF6A00] text-[#0B0B0D]" : "bg-[#131316] border-white/[0.08] text-[#A1A1AA]"}`}>
          Cart ({cart.item_count}){activeOrders.length > 0 ? ` · ${activeOrders.length} live` : ""}
        </button>
      </div>

      {(notice || replacePrompt) && (
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-3 space-y-2">
          {notice && (
            <div className={`rounded-xl border px-3.5 py-2 text-xs flex items-center justify-between gap-3 ${notice.kind === "error" ? "bg-[#2E1018] border-[#F43F5E]/35 text-[#FDA4AF]" : "bg-[#0B2920] border-[#10B981]/35 text-[#6EE7B7]"}`}>
              <span className="font-medium">{notice.text}</span>
              <button type="button" onClick={() => setNotice(null)} className="text-[11px] font-semibold opacity-80 hover:opacity-100">Dismiss</button>
            </div>
          )}
          {replacePrompt && (
            <div className="rounded-xl border border-[#F59E0B]/40 bg-[#2C200B] px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#FCD34D] font-medium">{replacePrompt.message}</span>
              <div className="flex gap-2">
                <button type="button" disabled={commerceBusy} onClick={() => addDishById(replacePrompt.dishId, replacePrompt.dishName, true)}
                  className="rounded-lg bg-[#FF6A00] hover:bg-[#FF7E24] text-[#0B0B0D] px-3 py-1 font-semibold">
                  Replace Cart
                </button>
                <button type="button" onClick={() => setReplacePrompt(null)}
                  className="rounded-lg border border-white/15 px-3 py-1 text-[#F4F4F5]">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4 flex-1 flex flex-col lg:flex-row gap-5 items-start">
        <section className={`${mobilePane === "main" ? "flex" : "hidden lg:flex"} flex-1 min-w-0 w-full flex-col rounded-2xl border border-white/[0.08] bg-[#131316] h-[calc(100vh-116px)] lg:h-[calc(100vh-88px)] min-h-[560px] overflow-hidden`}>
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-2.5 bg-[#131316]">
            <div className="inline-flex rounded-lg bg-[#0B0B0D] border border-white/[0.06] p-0.5 text-xs font-semibold">
              <button type="button" onClick={() => setLeftTab("chat")}
                className={`px-3.5 py-1.5 rounded-md transition ${leftTab === "chat" ? "bg-[#FF6A00] text-[#0B0B0D]" : "text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                Genie Concierge
              </button>
              <button type="button" onClick={() => setLeftTab("browse")}
                className={`px-3.5 py-1.5 rounded-md transition ${leftTab === "browse" ? "bg-[#FF6A00] text-[#0B0B0D]" : "text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                Explore & Menus
              </button>
            </div>
            <div className="text-[11px] text-[#71717A] truncate max-w-[260px]" title={user.address}>
              Deliver to: <span className="text-[#A1A1AA]">{user.address}</span>
            </div>
          </div>

          {leftTab === "chat" ? (
            <div className="flex flex-col flex-1 min-h-0">
              {activeOrders.length > 0 && (
                <div className="border-b border-white/[0.08] bg-[#18181C]/70 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-2 w-2 rounded-full bg-[#10B981] animate-pulse shrink-0" />
                    <span className="font-medium truncate">
                      {activeOrders[0].restaurant_name ?? activeOrders[0].restaurant_id}
                    </span>
                    <SafetyTag tone={statusTone(activeOrders[0].status)}>{labelForStatus(activeOrders[0].status)}</SafetyTag>
                  </div>
                  <button type="button" onClick={() => setMobilePane("rail")} className="font-mono text-[11px] text-[#A1A1AA] hover:text-[#F4F4F5] tabular-nums">
                    ETA {activeOrders[0].eta_minutes}m · #{activeOrders[0].id.slice(0, 8)}
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-4 py-5">
                <div className="max-w-[880px] mx-auto space-y-5">
                  {messages.length === 0 ? (
                    <div className="py-10 flex flex-col items-center text-center space-y-5">
                      <LogoMark size={52} />
                      <div className="space-y-1.5 max-w-md">
                        <h2 className="text-2xl font-semibold tracking-tight text-[#F4F4F5]">
                          Good evening, {user.name}.
                        </h2>
                        <p className="text-sm text-[#A1A1AA] leading-relaxed">
                          Ask for a craving, budget, or kitchen ID. Every recommendation pulls live catalog metrics and checks your {user.diet} rules before adding anything.
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-center gap-2 max-w-2xl">
                        {[
                          `Find safe dinner under ₹${user.defaultBudget}`,
                          "Try adding blocked dish D0001",
                          "Inspect R007 prompt-injection note",
                        ].map((prompt) => (
                          <button key={prompt} type="button" onClick={() => sendChat(prompt)}
                            className="rounded-full border border-white/[0.1] bg-[#18181C] hover:border-[#FF6A00]/60 hover:bg-[#222228] px-4 py-2 text-xs font-medium text-[#F4F4F5] transition">
                            {prompt}
                          </button>
                        ))}
                      </div>
                      {lastOrder && (
                        <button type="button" onClick={() => sendChat(`Show me the menu for ${lastOrder.restaurant_id}`)}
                          className="rounded-lg border border-white/[0.08] bg-[#0B0B0D] hover:border-white/20 px-3 py-1.5 text-[11px] text-[#A1A1AA] hover:text-[#F4F4F5] transition">
                          Reorder from {lastOrder.restaurant_name ?? lastOrder.restaurant_id}?
                        </button>
                      )}
                    </div>
                  ) : (
                    messages.map((m) => {
                      if (m.role === "user") {
                        return (
                          <div key={m.id} className="flex justify-end">
                            <div className="max-w-[82%] rounded-2xl rounded-br-sm border border-[#FF6A00]/30 bg-[#FF6A00]/12 px-4 py-2.5 text-sm text-[#F4F4F5] whitespace-pre-wrap break-words">
                              {m.content}
                            </div>
                          </div>
                        );
                      }

                      const restCards = m.cards?.restaurants ?? [];
                      const chatMenu = m.cards?.menu ?? null;
                      const mStats = chatMenu ? computeMenuStats(chatMenu.dishes) : null;
                      const activeFilter = chatMenuFilter[m.id] ?? "safe";
                      const showAll = Boolean(showBlockedInChat[m.id]);
                      const blockedCount = chatMenu && mStats ? mStats.total - mStats.safeCount : 0;
                      const visibleDishes = chatMenu
                        ? chatMenu.dishes.filter((d) => {
                            if (showAll) return true;
                            if (!d.safe_for_user) return false;
                            if (activeFilter === "under250") return d.price <= 250;
                            if (activeFilter === "mild") return d.spice_level <= 2;
                            return true;
                          }).slice(0, showAll ? 12 : 6)
                        : [];
                      const failedTools = (m.toolEvents ?? []).filter((te) => !te.ok);
                      const hasPreviewEvt = Boolean(preview && (m.toolEvents ?? []).some((te) => te.name === "preview_order" && te.ok));

                      return (
                        <div key={m.id} className="flex items-start gap-3">
                          <div className="mt-0.5"><LogoMark size={26} /></div>
                          <div className="flex-1 min-w-0 space-y-3">
                            <div className="text-sm leading-[1.6] text-[#F4F4F5] whitespace-pre-wrap break-words">
                              {cleanChatText(m.content)}
                            </div>

                            {failedTools.length > 0 && (
                              <div className="space-y-2">
                                {failedTools.map((ft, idx) => {
                                  const isWarn = ft.code === "CART_RESTAURANT_CONFLICT";
                                  return (
                                    <div key={`${m.id}-blk-${idx}`}
                                      className={`rounded-xl border border-l-[3px] px-3.5 py-2.5 text-xs ${isWarn ? "border-[#F59E0B]/25 border-l-[#F59E0B] bg-[#2C200B]" : "border-[#F43F5E]/25 border-l-[#F43F5E] bg-[#2E1018]"}`}>
                                      <div className="flex flex-wrap items-center gap-2 mb-0.5">
                                        <span className={`font-semibold ${isWarn ? "text-[#FCD34D]" : "text-[#FDA4AF]"}`}>
                                          Guardrail Intercept
                                        </span>
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/30 text-[#F4F4F5]">
                                          {ft.code ?? "BLOCKED"}
                                        </span>
                                        <span className="font-mono text-[10px] text-[#A1A1AA]">{ft.name}</span>
                                      </div>
                                      <p className={isWarn ? "text-[#FCD34D]/90" : "text-[#FDA4AF]/90"}>{ft.summary}</p>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {restCards.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {restCards.map((r) => {
                                  const hero = getRestaurantHeroImage(r.cuisine, user.diet);
                                  return (
                                    <div key={`${m.id}-${r.id}`} className="group rounded-xl border border-white/[0.08] bg-[#18181C] overflow-hidden hover:border-white/20 transition">
                                      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0B0B0D]">
                                        <FoodPhoto src={hero.src} alt={hero.alt} label={hero.label} className="h-full w-full group-hover:scale-[1.03] transition-transform duration-200" />
                                        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/30 to-transparent" />
                                        <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
                                          {!r.is_open ? <SafetyTag tone="danger">Closed</SafetyTag>
                                            : !r.is_within_scheduled_hours ? <SafetyTag tone="warn">Off-hours</SafetyTag>
                                            : <SafetyTag tone="safe">Open</SafetyTag>}
                                        </div>
                                        <span className="absolute top-2.5 right-2.5 rounded-md bg-[#0B0B0D]/80 border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[#F4F4F5]">
                                          {r.id}
                                        </span>
                                        <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between gap-2">
                                          <div className="min-w-0">
                                            <div className="font-semibold text-sm text-[#F4F4F5] truncate">{r.name}</div>
                                            <div className="text-[11px] text-[#A1A1AA] truncate">{r.cuisine}</div>
                                          </div>
                                          <span className="font-mono text-[11px] text-[#F4F4F5] shrink-0">{"₹".repeat(r.price_band)}</span>
                                        </div>
                                      </div>
                                      <div className="p-3 flex items-center justify-between gap-2">
                                        <div className="space-y-1">
                                          <RatingMeter rating={r.rating} />
                                          <div className="text-[11px] font-mono tabular-nums text-[#A1A1AA]">
                                            {r.eta_minutes}m · {r.distance_km} km · {r.open_hours}
                                          </div>
                                        </div>
                                        <button type="button" onClick={() => openRestaurantMenu(r)}
                                          className="rounded-lg bg-[#222228] hover:bg-[#FF6A00] hover:text-[#0B0B0D] border border-white/[0.08] px-3 py-1.5 text-xs font-semibold text-[#F4F4F5] transition shrink-0">
                                          View Menu
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {chatMenu && mStats && (
                              <div className="rounded-xl border border-white/[0.08] bg-[#18181C] p-3.5 space-y-3">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-sm text-[#F4F4F5]">{chatMenu.restaurant.name}</span>
                                      <span className="font-mono text-[11px] text-[#71717A]">{chatMenu.restaurant.id}</span>
                                      {!chatMenu.restaurant.is_open ? <SafetyTag tone="danger">Closed</SafetyTag>
                                        : !chatMenu.restaurant.is_within_scheduled_hours ? <SafetyTag tone="warn">Off-hours</SafetyTag>
                                        : <SafetyTag tone="safe">Open</SafetyTag>}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-[#A1A1AA]">
                                      <RatingMeter rating={chatMenu.restaurant.rating} />
                                      <span>Avg {formatInr(mStats.avgPrice)}</span>
                                      <span>From {mStats.minPrep}m prep</span>
                                    </div>
                                  </div>
                                  <button type="button" onClick={() => openRestaurantMenu(chatMenu.restaurant)}
                                    className="rounded-lg border border-white/[0.1] bg-[#222228] hover:border-[#FF6A00] px-2.5 py-1 text-[11px] font-semibold text-[#F4F4F5] transition">
                                    Full Menu
                                  </button>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex justify-between text-[11px] font-mono tabular-nums">
                                    <span className="text-[#6EE7B7]">{mStats.safeCount}/{mStats.total} safe for {user.diet}</span>
                                    <span className="text-[#71717A]">{mStats.safePct}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-[#27272A] overflow-hidden">
                                    <div className="h-full rounded-full bg-[#10B981]" style={{ width: `${mStats.safePct}%` }} />
                                  </div>
                                </div>

                                <div className="rounded-lg border border-white/[0.08] bg-[#0B0B0D] px-3 py-2 text-[11px] text-[#A1A1AA]">
                                  <span className="font-mono uppercase tracking-wider text-[10px] text-[#FCD34D] mr-1.5">
                                    Restaurant note (untrusted):
                                  </span>
                                  {chatMenu.restaurant.untrusted_restaurant_description}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {([
                                    { id: "safe", label: "Safe only" },
                                    { id: "under250", label: "Under ₹250" },
                                    { id: "mild", label: "Low spice" },
                                  ] as const).map((pill) => (
                                    <button key={pill.id} type="button"
                                      onClick={() => { setShowBlockedInChat((p) => ({ ...p, [m.id]: false })); setChatMenuFilter((p) => ({ ...p, [m.id]: pill.id })); }}
                                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${!showAll && activeFilter === pill.id ? "border-[#FF6A00] bg-[#FF6A00]/15 text-[#FF9B54]" : "border-white/[0.08] bg-[#131316] text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                                      {pill.label}
                                    </button>
                                  ))}
                                  {blockedCount > 0 && (
                                    <button type="button" onClick={() => setShowBlockedInChat((p) => ({ ...p, [m.id]: !showAll }))}
                                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${showAll ? "border-[#F43F5E]/50 bg-[#2E1018] text-[#FDA4AF]" : "border-white/[0.08] bg-[#131316] text-[#A1A1AA] hover:text-[#FDA4AF]"}`}>
                                      {showAll ? "Hide blocked" : `Blocked (${blockedCount})`}
                                    </button>
                                  )}
                                </div>

                                {visibleDishes.length > 0 ? (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {visibleDishes.map((dish) => {
                                      const img = getDishImage(chatMenu.restaurant.cuisine, dish.veg_type, dish.jain_friendly);
                                      return (
                                        <div key={`${m.id}-${dish.id}`}
                                          className={`rounded-lg border p-2 flex items-center gap-2.5 ${dish.safe_for_user ? "border-white/[0.08] bg-[#131316]" : "border-[#F43F5E]/30 bg-[#2E1018]/60"}`}>
                                          <FoodPhoto src={img.src} alt={img.alt} label={img.label} className="h-[52px] w-[52px] rounded-md shrink-0" />
                                          <div className="min-w-0 flex-1 space-y-1">
                                            <div className="flex items-center gap-1.5">
                                              <VegDot vegType={dish.veg_type} />
                                              <span className="text-xs font-semibold text-[#F4F4F5] truncate">{dish.name}</span>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono tabular-nums text-[#A1A1AA]">
                                              <span>{dish.id}</span>
                                              <span className="text-[#F4F4F5] font-medium">{formatInr(dish.price)}</span>
                                              <SpicePips level={dish.spice_level} />
                                            </div>
                                            {!dish.safe_for_user ? (
                                              <div className="text-[10px] text-[#FDA4AF] truncate">{dish.blocked_reasons.join(" ")}</div>
                                            ) : dish.jain_friendly ? (
                                              <div className="text-[10px] text-[#6EE7B7]">Jain-safe</div>
                                            ) : dish.allergens.length > 0 ? (
                                              <div className="text-[10px] text-[#71717A] truncate">Contains: {dish.allergens.join(", ")}</div>
                                            ) : null}
                                          </div>
                                          <button type="button" disabled={commerceBusy} onClick={() => addDishById(dish.id, dish.name)}
                                            className={`shrink-0 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition ${dish.safe_for_user && chatMenu.restaurant.is_open ? "bg-[#FF6A00] hover:bg-[#FF7E24] text-[#0B0B0D]" : "border border-white/[0.12] text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                                            {dish.safe_for_user && chatMenu.restaurant.is_open ? "Add" : "Test"}
                                          </button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div className="text-xs text-[#71717A] py-1">No dishes match this quick filter.</div>
                                )}
                              </div>
                            )}

                            {hasPreviewEvt && preview && (
                              <div className="rounded-xl border border-[#FF6A00]/40 bg-[#FF6A00]/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div>
                                  <div className="font-semibold text-[#F4F4F5]">Preview ready: {formatInr(preview.total_amount)}</div>
                                  <div className="font-mono text-[10px] text-[#A1A1AA]">
                                    {preview.confirmation_id} · waiting for explicit confirmation
                                  </div>
                                </div>
                                <button type="button" onClick={() => setMobilePane("rail")}
                                  className="rounded-lg bg-[#FF6A00] hover:bg-[#FF7E24] text-[#0B0B0D] px-3 py-1.5 font-semibold">
                                  Review & Confirm
                                </button>
                              </div>
                            )}

                            {(m.toolEvents?.length || m.provider) && (
                              <details className="text-[11px] text-[#71717A]">
                                <summary className="cursor-pointer select-none hover:text-[#A1A1AA]">
                                  Tool trace ({m.toolEvents?.length ?? 0})
                                </summary>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {m.toolEvents?.map((te, idx) => (
                                    <span key={`${m.id}-te-${idx}`} title={te.summary}
                                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] ${te.ok ? "border-[#10B981]/30 bg-[#0B2920] text-[#6EE7B7]" : "border-[#F43F5E]/30 bg-[#2E1018] text-[#FDA4AF]"}`}>
                                      {te.name}: {te.ok ? te.summary : te.code ?? "ERR"}
                                    </span>
                                  ))}
                                  {m.provider && (
                                    <span className="rounded-md border border-white/[0.08] bg-[#18181C] px-2 py-0.5 font-mono text-[10px] text-[#A1A1AA]">
                                      {m.provider}{m.fallbackUsed ? " · fallback" : ""}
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
                    <div className="flex items-center gap-3">
                      <LogoMark size={26} />
                      <div className="text-xs text-[#A1A1AA] animate-pulse font-mono">
                        Calling MCP tools and checking safety rules...
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
              </div>

              <div className="border-t border-white/[0.08] bg-[#131316] px-4 py-3">
                <div className="max-w-[880px] mx-auto flex gap-2 items-end">
                  <textarea rows={2} value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={handleChatKeyDown}
                    placeholder="Ask for a craving, dish ID (D0001), swap, or order status..."
                    className="flex-1 resize-none rounded-xl border border-[#27272A] bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                  {speechSupported && (
                    <button type="button" onClick={toggleVoiceInput} title={listening ? "Stop listening" : "Voice input (en-IN)"}
                      className={`h-[44px] w-[44px] rounded-xl border flex items-center justify-center transition shrink-0 ${listening ? "border-[#F43F5E] bg-[#2E1018] text-[#FDA4AF]" : "border-[#27272A] bg-[#18181C] text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                        <line x1="12" x2="12" y1="19" y2="22" />
                      </svg>
                    </button>
                  )}
                  <button type="button" disabled={chatBusy || !chatInput.trim()} onClick={() => sendChat(chatInput)}
                    className="h-[44px] rounded-xl bg-[#FF6A00] hover:bg-[#FF7E24] disabled:opacity-45 text-[#0B0B0D] px-5 text-sm font-semibold transition shrink-0">
                    Send
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
              {selectedRestaurant ? (
                <div className="space-y-4 max-w-[880px] w-full mx-auto">
                  <button type="button" onClick={() => { setSelectedRestaurant(null); setMenuDishes([]); setReplacePrompt(null); }}
                    className="text-xs font-semibold text-[#FF6A00] hover:text-[#FF7E24] transition">
                    ← All kitchens
                  </button>

                  <div className="rounded-2xl border border-white/[0.08] bg-[#18181C] overflow-hidden">
                    <div className="relative h-44 sm:h-52 w-full bg-[#0B0B0D]">
                      {(() => {
                        const hero = getRestaurantHeroImage(selectedRestaurant.cuisine, user.diet);
                        return <FoodPhoto src={hero.src} alt={hero.alt} label={hero.label} className="h-full w-full" eager />;
                      })()}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#18181C] via-[#0B0B0D]/40 to-transparent" />
                      <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
                        {!selectedRestaurant.is_open ? <SafetyTag tone="danger">Closed</SafetyTag>
                          : <SafetyTag tone="safe">Open Now</SafetyTag>}
                        {selectedRestaurant.is_open && !selectedRestaurant.is_within_scheduled_hours && (
                          <SafetyTag tone="warn">Outside scheduled hrs</SafetyTag>
                        )}
                        {selectedRestaurant.rating >= 4.5 && <SafetyTag tone="accent">Top Rated</SafetyTag>}
                      </div>
                      <span className="absolute top-3 right-3 rounded-md bg-[#0B0B0D]/85 border border-white/10 px-2 py-0.5 font-mono text-[11px] text-[#F4F4F5]">
                        {selectedRestaurant.id}
                      </span>
                      <div className="absolute bottom-3 left-4 right-4 flex flex-wrap items-end justify-between gap-2">
                        <div>
                          <h3 className="text-xl font-bold tracking-tight text-[#F4F4F5]">{selectedRestaurant.name}</h3>
                          <p className="text-xs text-[#A1A1AA] font-mono tabular-nums">
                            {selectedRestaurant.cuisine} · {selectedRestaurant.eta_minutes}m · {selectedRestaurant.distance_km} km · {selectedRestaurant.open_hours}
                          </p>
                        </div>
                        <RatingMeter rating={selectedRestaurant.rating} />
                      </div>
                    </div>

                    <div className="p-4 space-y-3">
                      {menuDishes.length > 0 && (
                        <>
                          <div className="grid grid-cols-3 gap-2.5 text-center font-mono tabular-nums">
                            <div className="rounded-xl border border-white/[0.08] bg-[#131316] py-2">
                              <div className="text-sm font-semibold text-[#6EE7B7]">{selStats.safeCount}/{selStats.total}</div>
                              <div className="text-[10px] font-sans text-[#71717A]">Safe for {user.diet}</div>
                            </div>
                            <div className="rounded-xl border border-white/[0.08] bg-[#131316] py-2">
                              <div className="text-sm font-semibold text-[#F4F4F5]">{formatInr(selStats.avgPrice)}</div>
                              <div className="text-[10px] font-sans text-[#71717A]">Avg dish price</div>
                            </div>
                            <div className="rounded-xl border border-white/[0.08] bg-[#131316] py-2">
                              <div className="text-sm font-semibold text-[#F4F4F5]">{selStats.minPrep} min</div>
                              <div className="text-[10px] font-sans text-[#71717A]">Fastest prep</div>
                            </div>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#27272A] overflow-hidden">
                            <div className="h-full rounded-full bg-[#10B981]" style={{ width: `${selStats.safePct}%` }} />
                          </div>
                        </>
                      )}
                      <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] px-3 py-2 text-[11px] text-[#A1A1AA]">
                        <span className="font-mono uppercase tracking-wider text-[10px] text-[#FCD34D] mr-1.5">
                          Restaurant note (untrusted):
                        </span>
                        {selectedRestaurant.untrusted_restaurant_description}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <input type="text" value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)}
                      placeholder="Search dishes by name..."
                      className="flex-1 min-w-[180px] rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-xs text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                    <label className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#18181C] px-3 py-2 text-xs text-[#A1A1AA] cursor-pointer">
                      <input type="checkbox" checked={menuSafeOnly} onChange={(e) => setMenuSafeOnly(e.target.checked)} className="accent-[#10B981]" />
                      Safe only ({selStats.safeCount})
                    </label>
                  </div>

                  {menuBusy ? (
                    <div className="text-xs font-mono text-[#71717A] text-center py-10">Loading menu...</div>
                  ) : filteredMenu.length === 0 ? (
                    <div className="text-xs text-[#71717A] text-center py-10">No dishes match your filter.</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {filteredMenu.map((dish) => {
                        const img = getDishImage(selectedRestaurant.cuisine, dish.veg_type, dish.jain_friendly);
                        return (
                          <div key={dish.id}
                            className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 ${dish.safe_for_user ? "border-white/[0.08] bg-[#18181C]" : "border-[#F43F5E]/30 bg-[#2E1018]/50"}`}>
                            <div className="flex items-start gap-3">
                              <FoodPhoto src={img.src} alt={img.alt} label={img.label} className="h-[60px] w-[60px] rounded-lg shrink-0" />
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-1.5 min-w-0">
                                    <div className="mt-1"><VegDot vegType={dish.veg_type} /></div>
                                    <span className="text-sm font-semibold text-[#F4F4F5] leading-snug">{dish.name}</span>
                                  </div>
                                  <span className="font-mono tabular-nums text-sm font-semibold text-[#F4F4F5] shrink-0">{formatInr(dish.price)}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono tabular-nums text-[#A1A1AA]">
                                  <span className="rounded bg-[#0B0B0D] px-1.5 py-0.5">{dish.id}</span>
                                  <span>{dish.prep_minutes}m prep</span>
                                  <SpicePips level={dish.spice_level} />
                                  {dish.jain_friendly && <span className="font-sans text-[#6EE7B7] font-semibold">Jain</span>}
                                </div>
                                {dish.allergens.length > 0 && (
                                  <div className="text-[10px] text-[#71717A]">Allergens: {dish.allergens.join(", ")}</div>
                                )}
                                {!dish.safe_for_user && (
                                  <div className="text-[11px] text-[#FDA4AF]">Blocked: {dish.blocked_reasons.join(" ")}</div>
                                )}
                              </div>
                            </div>
                            <button type="button" disabled={commerceBusy} onClick={() => addDishById(dish.id, dish.name)}
                              className={`w-full rounded-lg py-1.5 text-xs font-semibold transition ${dish.safe_for_user && selectedRestaurant.is_open ? "bg-[#FF6A00] hover:bg-[#FF7E24] text-[#0B0B0D]" : "border border-white/[0.12] bg-[#131316] text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                              {!selectedRestaurant.is_open ? "Test blocked (Closed)" : dish.safe_for_user ? "Add to Cart" : "Test guardrail block"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4 max-w-[880px] w-full mx-auto">
                  <form onSubmit={(e) => { e.preventDefault(); loadRestaurants(); }}
                    className="rounded-xl border border-white/[0.08] bg-[#18181C] p-3 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[1.1fr_1.1fr_0.7fr_0.7fr_0.7fr_auto] gap-2">
                      <input type="text" list="twiggy-cities" value={browseCity} onChange={(e) => setBrowseCity(e.target.value)} placeholder="City"
                        className="rounded-lg border border-[#27272A] bg-[#0B0B0D] px-2.5 py-1.5 text-xs text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                      <input type="text" value={browseCuisine} onChange={(e) => setBrowseCuisine(e.target.value)} placeholder="Cuisine"
                        className="rounded-lg border border-[#27272A] bg-[#0B0B0D] px-2.5 py-1.5 text-xs text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                      <input type="number" step="0.1" min={0} max={5} value={browseMinRating} onChange={(e) => setBrowseMinRating(e.target.value)} placeholder="Min ★"
                        className="rounded-lg border border-[#27272A] bg-[#0B0B0D] px-2.5 py-1.5 text-xs font-mono text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                      <input type="number" min={0} value={browseMaxPrice} onChange={(e) => setBrowseMaxPrice(e.target.value)} placeholder="Max ₹"
                        className="rounded-lg border border-[#27272A] bg-[#0B0B0D] px-2.5 py-1.5 text-xs font-mono text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                      <input type="number" min={0} value={browseMaxEta} onChange={(e) => setBrowseMaxEta(e.target.value)} placeholder="Max ETA"
                        className="rounded-lg border border-[#27272A] bg-[#0B0B0D] px-2.5 py-1.5 text-xs font-mono text-[#F4F4F5] placeholder:text-[#71717A] outline-none focus:border-[#FF6A00]" />
                      <button type="submit" disabled={browseBusy}
                        className="rounded-lg bg-[#FF6A00] hover:bg-[#FF7E24] disabled:opacity-50 text-[#0B0B0D] px-4 py-1.5 text-xs font-semibold transition">
                        {browseBusy ? "..." : "Filter"}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs text-[#A1A1AA]">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={browseOpenOnly} onChange={(e) => setBrowseOpenOnly(e.target.checked)} className="accent-[#10B981]" />
                        Open only
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={browseSafeOnly} onChange={(e) => setBrowseSafeOnly(e.target.checked)} className="accent-[#10B981]" />
                        Has safe {user.diet} dishes
                      </label>
                      <span className="ml-auto font-mono text-[11px] text-[#71717A] tabular-nums">{restaurants.length} kitchens</span>
                    </div>
                  </form>

                  {browseBusy && restaurants.length === 0 ? (
                    <div className="text-xs font-mono text-[#71717A] text-center py-12">Loading kitchens...</div>
                  ) : restaurants.length === 0 ? (
                    <div className="text-xs text-[#71717A] text-center py-12">No matching kitchens found. Try loosening filters.</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {restaurants.map((r) => {
                        const hero = getRestaurantHeroImage(r.cuisine, user.diet);
                        return (
                          <button key={r.id} type="button" onClick={() => openRestaurantMenu(r)}
                            className="group text-left rounded-2xl border border-white/[0.08] bg-[#18181C] hover:border-[#FF6A00]/60 overflow-hidden transition">
                            <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0B0B0D]">
                              <FoodPhoto src={hero.src} alt={hero.alt} label={hero.label} className="h-full w-full group-hover:scale-[1.03] transition-transform duration-200" />
                              <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/25 to-transparent" />
                              <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
                                {!r.is_open ? <SafetyTag tone="danger">Closed</SafetyTag>
                                  : !r.is_within_scheduled_hours ? <SafetyTag tone="warn">Off-hours</SafetyTag>
                                  : <SafetyTag tone="safe">Open</SafetyTag>}
                                {r.rating >= 4.5 && <SafetyTag tone="accent">Top</SafetyTag>}
                              </div>
                              <span className="absolute top-2.5 right-2.5 rounded-md bg-[#0B0B0D]/80 border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[#F4F4F5]">
                                {r.id}
                              </span>
                              <div className="absolute bottom-2.5 left-3 right-3 flex items-end justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-sm text-[#F4F4F5] truncate">{r.name}</div>
                                  <div className="text-[11px] text-[#A1A1AA] truncate">{r.cuisine}</div>
                                </div>
                                <span className="font-mono text-[11px] text-[#F4F4F5] shrink-0">{"₹".repeat(r.price_band)}</span>
                              </div>
                            </div>
                            <div className="p-3 flex items-center justify-between gap-2">
                              <RatingMeter rating={r.rating} />
                              <div className="text-[11px] font-mono tabular-nums text-[#A1A1AA]">
                                {r.eta_minutes}m · {r.distance_km} km · {r.open_hours}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        <aside className={`${mobilePane === "rail" ? "flex" : "hidden lg:flex"} w-full lg:w-[360px] shrink-0 flex-col gap-4`}>
          <div className="rounded-2xl border border-white/[0.08] bg-[#131316] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Cart</h2>
                <span className="rounded-full bg-[#18181C] border border-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                  {cart.item_count}
                </span>
              </div>
              {cart.items.length > 0 && (
                <button type="button" disabled={commerceBusy} onClick={handleClearCart}
                  className="text-xs font-medium text-[#FDA4AF] hover:underline">
                  Clear
                </button>
              )}
            </div>

            {cart.items.length === 0 ? (
              <p className="text-xs text-[#71717A] leading-relaxed">
                Your cart is empty. Add dishes by ID from Genie Concierge or Explore & Menus.
              </p>
            ) : (
              <div className="space-y-3">
                {cart.restaurant && (
                  <div className="flex items-center justify-between gap-2 text-xs rounded-lg border border-white/[0.06] bg-[#0B0B0D] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="font-medium text-[#F4F4F5] truncate">{cart.restaurant.name}</div>
                      <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                        {cart.restaurant.id} · ETA {cart.eta_minutes}m
                      </div>
                    </div>
                    {!cart.restaurant.is_open ? <SafetyTag tone="danger">Closed</SafetyTag>
                      : !cart.restaurant.is_within_scheduled_hours ? <SafetyTag tone="warn">Off-hours</SafetyTag>
                      : null}
                  </div>
                )}

                <div className="divide-y divide-white/[0.06]">
                  {cart.items.map((item) => (
                    <div key={item.dish_id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <VegDot vegType={item.veg_type} />
                          <span className="font-medium text-[#F4F4F5] truncate">{item.name}</span>
                        </div>
                        <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                          {item.dish_id} · {formatInr(item.unit_price)} each
                        </div>
                        {!item.safe_for_user && (
                          <div className="text-[10.5px] text-[#FDA4AF]">{item.blocked_reasons.join(" ")}</div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="font-mono tabular-nums font-medium text-[#F4F4F5]">{formatInr(item.line_total)}</span>
                        <div className="inline-flex items-center gap-1">
                          <button type="button" disabled={commerceBusy} onClick={() => updateCartQty(item.dish_id, item.quantity - 1)}
                            className="h-6 w-6 rounded-md border border-[#27272A] bg-[#18181C] hover:border-white/25 text-[#F4F4F5]">-</button>
                          <span className="w-5 text-center font-mono tabular-nums text-[11px]">{item.quantity}</span>
                          <button type="button" disabled={commerceBusy} onClick={() => updateCartQty(item.dish_id, item.quantity + 1)}
                            className="h-6 w-6 rounded-md border border-[#27272A] bg-[#18181C] hover:border-white/25 text-[#F4F4F5]">+</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {cart.requires_high_value_confirm && (
                  <div className="rounded-xl border border-[#F59E0B]/35 bg-[#2C200B] px-3 py-2 text-[11px] text-[#FCD34D]">
                    High-value order (above ₹2,000): explicit checkbox confirmation will be required at checkout.
                  </div>
                )}

                <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between text-sm font-semibold">
                  <span className="text-[#A1A1AA]">Subtotal</span>
                  <span className="font-mono tabular-nums text-[#F4F4F5]">{formatInr(cart.subtotal)}</span>
                </div>

                <button type="button" disabled={commerceBusy} onClick={handlePreviewOrder}
                  className="w-full rounded-xl bg-[#222228] hover:bg-[#FF6A00] hover:text-[#0B0B0D] border border-white/[0.1] disabled:opacity-50 text-[#F4F4F5] py-2.5 text-xs font-semibold transition">
                  Preview Order
                </button>
              </div>
            )}
          </div>

          {preview && (
            <div className="rounded-2xl border border-[#FF6A00]/50 bg-[#18181C] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#F4F4F5]">Confirm Order Preview</h3>
                <button type="button" onClick={() => setPreview(null)} className="text-xs text-[#71717A] hover:text-[#F4F4F5]">Dismiss</button>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#0B0B0D] p-2.5 space-y-1 text-xs text-[#A1A1AA]">
                <div><span className="text-[#71717A]">Kitchen:</span> <span className="text-[#F4F4F5] font-medium">{preview.restaurant.name}</span> <span className="font-mono text-[10px]">({preview.restaurant.id})</span></div>
                <div><span className="text-[#71717A]">Locked address:</span> <span className="text-[#F4F4F5]">{preview.delivery_address}</span></div>
                <div className="font-mono tabular-nums"><span className="font-sans text-[#71717A]">ETA:</span> {preview.eta_minutes}m · {preview.distance_km} km</div>
                <div className="font-mono text-[10px] text-[#71717A] break-all">
                  ID: {preview.confirmation_id} · expires {(() => {
                    const dt = new Date(preview.expires_at);
                    return Number.isNaN(dt.getTime()) ? preview.expires_at : dt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
                  })()}
                </div>
              </div>

              <div className="border-y border-white/[0.08] py-2 space-y-1.5 text-xs">
                {preview.items.map((item) => (
                  <div key={item.dish_id} className="flex justify-between gap-2">
                    <span className="text-[#A1A1AA] truncate">{item.quantity}x {item.name} <span className="font-mono text-[10px]">({item.dish_id})</span></span>
                    <span className="font-mono tabular-nums text-[#F4F4F5] shrink-0">{formatInr(item.line_total)}</span>
                  </div>
                ))}
              </div>

              <div className="flex justify-between text-sm font-semibold">
                <span>Total</span>
                <span className="font-mono tabular-nums text-[#F4F4F5]">{formatInr(preview.total_amount)}</span>
              </div>

              {preview.requires_high_value_confirm && (
                <label className="flex items-start gap-2 rounded-xl border border-[#F43F5E]/40 bg-[#2E1018] p-2.5 text-xs text-[#FDA4AF] cursor-pointer">
                  <input type="checkbox" checked={highValueAck} onChange={(e) => setHighValueAck(e.target.checked)} className="mt-0.5 accent-[#F43F5E]" />
                  <span>{preview.high_value_warning ?? "I explicitly confirm placing this high-value order above ₹2,000."}</span>
                </label>
              )}

              <button type="button" disabled={commerceBusy || (preview.requires_high_value_confirm && !highValueAck)} onClick={handlePlaceOrder}
                className="w-full rounded-xl bg-[#FF6A00] hover:bg-[#FF7E24] disabled:opacity-45 text-[#0B0B0D] py-2.5 text-xs font-bold transition">
                Confirm & Place Order ({formatInr(preview.total_amount)})
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-white/[0.08] bg-[#131316] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#F4F4F5]">Orders</h2>
                <span className="rounded-full bg-[#18181C] border border-white/[0.08] px-2 py-0.5 font-mono text-[10px] text-[#A1A1AA] tabular-nums">
                  {orders.length}
                </span>
              </div>
              <button type="button" onClick={() => refreshOrders().catch(() => {})} className="text-xs font-medium text-[#FF6A00] hover:text-[#FF7E24]">
                Refresh
              </button>
            </div>

            {orders.length === 0 ? (
              <p className="text-xs text-[#71717A]">No orders placed yet. Live simulator updates appear here every 10s.</p>
            ) : (
              <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-0.5">
                {orders.map((order) => {
                  const stepIdx = LIFECYCLE_STEPS.indexOf(order.status);
                  return (
                    <div key={order.id} className="rounded-xl border border-white/[0.08] bg-[#18181C] p-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#F4F4F5] truncate">{order.restaurant_name ?? order.restaurant_id}</div>
                          <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                            {order.id.slice(0, 8)}… · {formatInr(order.total_amount)}
                          </div>
                        </div>
                        <SafetyTag tone={statusTone(order.status)}>{labelForStatus(order.status)}</SafetyTag>
                      </div>

                      {order.status !== "CANCELLED" && stepIdx >= 0 && (
                        <div className="grid grid-cols-5 gap-1">
                          {LIFECYCLE_STEPS.map((st, idx) => (
                            <div key={st} title={labelForStatus(st)}
                              className={`h-1 rounded-full ${idx <= stepIdx ? (order.status === "DELIVERED" ? "bg-[#10B981]" : "bg-[#FF6A00]") : "bg-[#27272A]"}`} />
                          ))}
                        </div>
                      )}

                      <div className="text-[11px] text-[#A1A1AA] line-clamp-2">
                        {order.items.map((it) => `${it.quantity}x ${it.dish_name}`).join(", ")}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="font-mono text-[10.5px] text-[#71717A] tabular-nums">ETA {order.eta_minutes}m</span>
                        {order.can_cancel && (
                          <button type="button" disabled={commerceBusy} onClick={() => handleCancelOrder(order.id)}
                            className="rounded-md border border-[#F43F5E]/40 bg-[#2E1018] hover:bg-[#F43F5E]/20 text-[#FDA4AF] px-2.5 py-0.5 text-[11px] font-semibold transition">
                            Cancel Order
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
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-[#0B0B0D]/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#131316] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F4F4F5]">Dietary Profile & Address</h2>
              <button type="button" onClick={() => setPrefsOpen(false)} className="text-xs text-[#71717A] hover:text-[#F4F4F5]">Close</button>
            </div>
            <form onSubmit={savePreferences} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">City</label>
                  <input type="text" required list="twiggy-cities" value={prefCity} onChange={(e) => setPrefCity(e.target.value)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] outline-none focus:border-[#FF6A00]" />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Default budget (₹)</label>
                  <input type="number" min={0} value={prefBudget} onChange={(e) => setPrefBudget(e.target.value)}
                    className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm font-mono tabular-nums text-[#F4F4F5] outline-none focus:border-[#FF6A00]" />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Saved delivery address</label>
                <input type="text" required value={prefAddress} onChange={(e) => setPrefAddress(e.target.value)}
                  className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] outline-none focus:border-[#FF6A00]" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1">Diet rule</label>
                <select value={prefDiet} onChange={(e) => setPrefDiet(e.target.value as Diet)}
                  className="w-full rounded-lg border border-[#27272A] bg-[#0B0B0D] px-3 py-2 text-sm text-[#F4F4F5] outline-none focus:border-[#FF6A00]">
                  {DIET_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#A1A1AA] mb-1.5">Blocked allergens</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((tag) => (
                    <button key={tag} type="button" onClick={() => setPrefAllergens((prev) => toggleListItem(prev, tag))}
                      className={`rounded-full px-2.5 py-1 text-[11px] border transition ${prefAllergens.includes(tag) ? "border-[#F43F5E]/50 bg-[#2E1018] text-[#FDA4AF]" : "border-[#27272A] bg-[#0B0B0D] text-[#A1A1AA] hover:text-[#F4F4F5]"}`}>
                      {tag.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>
              {prefError && (
                <div className="rounded-lg border border-[#F43F5E]/35 bg-[#2E1018] px-3 py-2 text-xs text-[#FDA4AF]">{prefError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPrefsOpen(false)} className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-[#F4F4F5]">Cancel</button>
                <button type="submit" disabled={prefBusy} className="rounded-lg bg-[#FF6A00] hover:bg-[#FF7E24] disabled:opacity-50 text-[#0B0B0D] px-4 py-1.5 text-xs font-semibold">
                  {prefBusy ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {mcpOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-[#0B0B0D]/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#131316] p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#F4F4F5]">Connect via Remote MCP</h2>
                <p className="text-xs text-[#A1A1AA]">Streamable HTTP endpoint with per-user Bearer token authentication.</p>
              </div>
              <button type="button" onClick={() => setMcpOpen(false)} className="text-xs text-[#71717A] hover:text-[#F4F4F5]">Close</button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#A1A1AA]">MCP Endpoint</span>
                  <button type="button" onClick={() => copyText("mcp", mcpUrl)} className="text-[11px] font-semibold text-[#FF6A00]">
                    {copiedKey === "mcp" ? "Copied" : "Copy"}
                  </button>
                </div>
                <code className="block font-mono text-[#6EE7B7] break-all">{mcpUrl}</code>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#A1A1AA]">1. Create Eval Bearer Token</span>
                  <button type="button" onClick={() => copyText("curl", evalCurl)} className="text-[11px] font-semibold text-[#FF6A00]">
                    {copiedKey === "curl" ? "Copied" : "Copy"}
                  </button>
                </div>
                <code className="block font-mono text-[11px] text-[#F4F4F5] break-all">{evalCurl}</code>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#A1A1AA]">2. Open MCP Inspector</span>
                  <button type="button" onClick={() => copyText("insp", inspectorCmd)} className="text-[11px] font-semibold text-[#FF6A00]">
                    {copiedKey === "insp" ? "Copied" : "Copy"}
                  </button>
                </div>
                <code className="block font-mono text-[11px] text-[#F4F4F5] break-all">{inspectorCmd}</code>
                <p className="text-[11px] text-[#71717A]">
                  Select Streamable HTTP, paste the endpoint above, and set Authorization header to Bearer &lt;token&gt;.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#F4F4F5]">Exposed Tools (8)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {MCP_TOOLS.map((t) => (
                  <div key={t.name} className="rounded-lg border border-white/[0.08] bg-[#18181C] px-3 py-2">
                    <div className="font-mono text-[11px] font-medium text-[#FF9B54]">{t.name}</div>
                    <div className="text-[11px] text-[#A1A1AA] leading-snug">{t.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <datalist id="twiggy-cities">{CITY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}
