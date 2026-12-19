export interface CategoryLabels {
  key: string;
  label: string;
  ordersNav: string;
  ordersHeading: string;
  prepTitle: string;
  itemSingular: string;
  itemPlural: string;
  runnerLabel: string;
  locationHeader: string;
  planColumnLabel: string;
  showAddress: boolean;
  actionCompleteLabel: string;
  emptyHint: string;
}

export const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: "tiffin", label: "Tiffin Service" },
  { value: "tutor", label: "Tutor / Coaching" },
  { value: "milk", label: "Milk Delivery" },
  { value: "laundry", label: "Laundry Service" },
  { value: "water", label: "Water Supplier" },
  { value: "newspaper", label: "Newspaper Vendor" },
];

const LABELS_MAP: Record<string, CategoryLabels> = {
  tiffin: {
    key: "tiffin",
    label: "Tiffin Service",
    ordersNav: "Orders & Deliveries",
    ordersHeading: "Orders & Deliveries",
    prepTitle: "Meals to Prepare",
    itemSingular: "meal",
    itemPlural: "meals",
    runnerLabel: "Rider",
    locationHeader: "Delivery address",
    planColumnLabel: "Meal plan",
    showAddress: true,
    actionCompleteLabel: "Mark delivered",
    emptyHint: "Deliveries follow your plan schedule or any shifted dates.",
  },
  tutor: {
    key: "tutor",
    label: "Tutor / Coaching",
    ordersNav: "Classes & Schedule",
    ordersHeading: "Classes & Attendance",
    prepTitle: "Classes Scheduled",
    itemSingular: "class",
    itemPlural: "classes",
    runnerLabel: "Instructor",
    locationHeader: "Location / Batch",
    planColumnLabel: "Batch / Plan",
    showAddress: false,
    actionCompleteLabel: "Mark attended",
    emptyHint: "No classes scheduled on this date. Use Shift Date to reschedule a batch.",
  },
  milk: {
    key: "milk",
    label: "Milk Delivery",
    ordersNav: "Daily Deliveries",
    ordersHeading: "Daily Milk Deliveries",
    prepTitle: "Litres to Deliver",
    itemSingular: "litre",
    itemPlural: "litres",
    runnerLabel: "Runner",
    locationHeader: "Delivery address",
    planColumnLabel: "Milk plan",
    showAddress: true,
    actionCompleteLabel: "Mark delivered",
    emptyHint: "Deliveries follow your morning/evening subscription schedule.",
  },
  laundry: {
    key: "laundry",
    label: "Laundry Service",
    ordersNav: "Pickups & Drops",
    ordersHeading: "Pickups & Drops",
    prepTitle: "Pickups Scheduled",
    itemSingular: "bundle",
    itemPlural: "bundles",
    runnerLabel: "Pickup runner",
    locationHeader: "Pickup address",
    planColumnLabel: "Service plan",
    showAddress: true,
    actionCompleteLabel: "Mark completed",
    emptyHint: "Pickups and drops follow active laundry plans or shifted dates.",
  },
  water: {
    key: "water",
    label: "Water Supplier",
    ordersNav: "Jar Deliveries",
    ordersHeading: "Water Jar Deliveries",
    prepTitle: "Jars to Deliver",
    itemSingular: "jar",
    itemPlural: "jars",
    runnerLabel: "Rider",
    locationHeader: "Delivery address",
    planColumnLabel: "Water plan",
    showAddress: true,
    actionCompleteLabel: "Mark delivered",
    emptyHint: "No jar deliveries scheduled on this date.",
  },
  newspaper: {
    key: "newspaper",
    label: "Newspaper Vendor",
    ordersNav: "Morning Drops",
    ordersHeading: "Newspaper Drops",
    prepTitle: "Copies to Drop",
    itemSingular: "copy",
    itemPlural: "copies",
    runnerLabel: "Carrier",
    locationHeader: "Drop address",
    planColumnLabel: "Subscription",
    showAddress: true,
    actionCompleteLabel: "Mark delivered",
    emptyHint: "No drops scheduled on this date.",
  },
};

export function getCategoryLabels(category?: string | null): CategoryLabels {
  const key = (category || "tiffin").trim().toLowerCase();
  return LABELS_MAP[key] || LABELS_MAP.tiffin;
}
