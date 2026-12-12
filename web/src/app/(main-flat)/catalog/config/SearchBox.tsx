"use client";

import { useState, useEffect } from "react";
import { readConfigSearch, writeConfigSearch } from "@/lib/catalog/configSearchUrl";

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

type SearchBoxProps = {
  onSearchChange: (query: string) => void;
  placeholder?: string;
  className?: string;
  queryKey: string;
};

export function SearchBox({ onSearchChange, placeholder = "Search…", className, queryKey }: SearchBoxProps) {
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const sync = () => {
      const value = readConfigSearch(window.location.search, queryKey);
      setSearchQuery(value);
      onSearchChange(value);
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [onSearchChange, queryKey]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);
    onSearchChange(value);
    
    // Update URL without page reload
    if (typeof window !== "undefined") {
      window.history.pushState({}, "", `${window.location.pathname}${writeConfigSearch(window.location.search, queryKey, value)}`);
    }
  };

  return (
    <input
      type="text"
      value={searchQuery}
      onChange={handleChange}
      placeholder={placeholder}
      className={cx(
        "w-full max-w-sm rounded-xl border bg-white/70 px-3 py-2 text-sm outline-none placeholder:text-black/40 transition focus:border-black/20 focus:ring-2 focus:ring-black/5 dark:bg-white/5 dark:text-white dark:placeholder:text-white/40 dark:border-white/10 dark:focus:border-white/20 dark:focus:ring-white/5",
        className,
      )}
      style={{ borderColor: "var(--sb-border)" }}
    />
  );
}
