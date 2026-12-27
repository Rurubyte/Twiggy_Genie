import { z } from "zod";
import { searchRestaurants, type RestaurantSearchFilters } from "@/lib/services/commerce";
import { invalidRequest } from "@/lib/http";
import { withAuth } from "@/lib/with-auth";

const searchSchema = z.object({
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_price: z.coerce.number().int().positive().optional(),
  max_eta_minutes: z.coerce.number().int().positive().optional(),
  is_open: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

function searchFilters(data: z.infer<typeof searchSchema>): RestaurantSearchFilters {
  return {
    city: data.city,
    cuisine: data.cuisine,
    diet: data.diet,
    minRating: data.min_rating,
    maxPrice: data.max_price,
    maxEtaMinutes: data.max_eta_minutes,
    isOpen: data.is_open,
  };
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const parsed = searchSchema.safeParse({
    city: params.get("city") ?? undefined,
    cuisine: params.get("cuisine") ?? undefined,
    diet: params.get("diet") ?? undefined,
    min_rating: params.get("min_rating") ?? undefined,
    max_price: params.get("max_price") ?? undefined,
    max_eta_minutes: params.get("max_eta_minutes") ?? undefined,
    is_open: params.get("is_open") ?? undefined,
  });
  if (!parsed.success) return invalidRequest(parsed.error);

  return withAuth(req, (user) => searchRestaurants(user, searchFilters(parsed.data)));
}
