// DEC97 (task m1, item ب, owner decision ب1): one icon per category, from lucide-react 1.80.0
// (ISC). Decorative only (aria-hidden): the category's name is always written next to it or given
// by the element that holds it, never the icon alone. Task m2 reuses it.
import { BookOpen, Car, Laptop, Package, PencilRuler, Shirt, Sofa } from "lucide-react";

/** The category's icon; a key the list does not know (a category added later) gets «أخرى»'s. */
export function CategoryIcon({ category, size = 24 }: { category: string; size?: number }) {
  const props = { size, strokeWidth: 1.75, "aria-hidden": true, focusable: "false" } as const;
  // A switch, not a component picked from a map during render (react-hooks/static-components).
  switch (category) {
    case "books_study":
      return <BookOpen {...props} />;
    case "electronics":
      return <Laptop {...props} />;
    case "room_furniture":
      return <Sofa {...props} />;
    case "university_supplies":
      return <PencilRuler {...props} />;
    case "clothing_personal":
      return <Shirt {...props} />;
    case "vehicles":
      return <Car {...props} />;
    default:
      return <Package {...props} />;
  }
}
