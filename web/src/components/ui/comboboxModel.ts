import { foldForSearch } from "@/lib/searchFold";
import type { ComboboxOption } from "./Combobox";

export function exactComboboxOption(options: readonly ComboboxOption[], query: string): ComboboxOption | null {
  const folded = foldForSearch(query);
  return folded ? options.find((option) => foldForSearch(option.label) === folded) ?? null : null;
}
