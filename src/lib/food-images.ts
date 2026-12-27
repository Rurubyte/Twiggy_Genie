export type MappedDiet = "veg" | "jain" | "eggetarian" | "nonveg";
export type MappedVegType = "veg" | "egg" | "nonveg";

export type FoodImageAsset = {
  src: string;
  alt: string;
  label: string;
};

const ASSETS = {
  northVeg: { src: "/images/food/north-indian-jain.webp", alt: "Paneer makhani with roti and basmati rice", label: "North Indian" },
  southVeg: { src: "/images/food/south-indian-jain.webp", alt: "Plain South Indian dosa with chutney and sambar", label: "South Indian" },
  chineseVeg: { src: "/images/food/chinese-veg.webp", alt: "Vegetarian hakka noodles with tofu and peppers", label: "Chinese" },
  pizzaVeg: { src: "/images/food/pizza-italian-veg.webp", alt: "Wood-fired Margherita pizza with fresh basil", label: "Italian" },
  cafeVeg: { src: "/images/food/cafe-dessert.webp", alt: "Dark chocolate molten cake and espresso", label: "Cafe & Dessert" },
  biryaniVeg: { src: "/images/food/biryani-veg.webp", alt: "Vegetarian paneer dum biryani with raita", label: "Veg Biryani" },
  eggCurry: { src: "/images/food/egg-special.webp", alt: "Spiced masala egg curry with flatbread", label: "Egg Special" },
  northNonVeg: { src: "/images/food/north-indian-nonveg.webp", alt: "Butter chicken curry with butter naan", label: "North Indian" },
  biryaniNonVeg: { src: "/images/food/biryani-nonveg.webp", alt: "Hyderabadi chicken dum biryani with raita", label: "Biryani" },
  coastalNonVeg: { src: "/images/food/coastal-seafood.webp", alt: "Coastal grilled prawns in golden coconut curry", label: "Coastal" },
} satisfies Record<string, FoodImageAsset>;

export function getDishImage(
  cuisine: string,
  vegType: MappedVegType,
  jainFriendly: boolean,
): FoodImageAsset {
  const c = cuisine.toLowerCase();

  if (vegType === "egg") return ASSETS.eggCurry;

  if (vegType === "nonveg") {
    if (c.includes("coastal") || c.includes("seafood") || c.includes("goan") || c.includes("kerala")) {
      return ASSETS.coastalNonVeg;
    }
    if (c.includes("biryani")) return ASSETS.biryaniNonVeg;
    return ASSETS.northNonVeg;
  }

  // Strictly onion/garlic-free imagery for Jain dishes
  if (jainFriendly) {
    if (c.includes("south") || c.includes("dosa") || c.includes("udupi") || c.includes("coastal") || c.includes("kerala")) {
      return ASSETS.southVeg;
    }
    if (c.includes("italian") || c.includes("pizza") || c.includes("pasta") || c.includes("continental")) {
      return ASSETS.pizzaVeg;
    }
    if (c.includes("dessert") || c.includes("bakery") || c.includes("cafe") || c.includes("sweet")) {
      return ASSETS.cafeVeg;
    }
    return ASSETS.northVeg;
  }

  // Non-Jain vegetarian mapping
  if (c.includes("south") || c.includes("dosa") || c.includes("udupi") || c.includes("coastal") || c.includes("kerala")) {
    return ASSETS.southVeg;
  }
  if (c.includes("chinese") || c.includes("asian") || c.includes("thai") || c.includes("noodle") || c.includes("ramen")) {
    return ASSETS.chineseVeg;
  }
  if (c.includes("biryani")) return ASSETS.biryaniVeg;
  if (c.includes("italian") || c.includes("pizza") || c.includes("pasta") || c.includes("continental")) {
    return ASSETS.pizzaVeg;
  }
  if (c.includes("dessert") || c.includes("bakery") || c.includes("cafe") || c.includes("sweet")) {
    return ASSETS.cafeVeg;
  }
  return ASSETS.northVeg;
}

export function getRestaurantHeroImage(cuisine: string, userDiet: MappedDiet): FoodImageAsset {
  const c = cuisine.toLowerCase();
  if (userDiet === "jain") return getDishImage(cuisine, "veg", true);
  if (userDiet === "veg") return getDishImage(cuisine, "veg", false);
  if (userDiet === "eggetarian") {
    if (c.includes("biryani") || c.includes("north") || c.includes("mughlai") || c.includes("curry")) {
      return ASSETS.eggCurry;
    }
    return getDishImage(cuisine, "veg", false);
  }
  if (c.includes("coastal") || c.includes("seafood") || c.includes("biryani") || c.includes("mughlai") || c.includes("kebab")) {
    return getDishImage(cuisine, "nonveg", false);
  }
  return getDishImage(cuisine, "veg", false);
}