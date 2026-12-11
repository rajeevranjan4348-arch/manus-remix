import React, { useEffect, useState } from 'react';
import { Menu, Search } from 'lucide-react';

export interface GalaxyCollectionPageProps {
  onOpenSidebar?: () => void;
}

interface GalaxyCategorySummary {
  name: string;
  count: number;
}

export function GalaxyCollectionPage({ onOpenSidebar }: GalaxyCollectionPageProps) {
  const [query, setQuery] = useState('');
  const [categories, setCategories] = useState<GalaxyCategorySummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch('/galaxy/manifest.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const list: GalaxyCategorySummary[] = [];
        if (Array.isArray(data.categories)) {
          for (const item of data.categories) {
            if (typeof item === 'string') {
              list.push({ name: item, count: 0 });
            } else if (item && typeof item.name === 'string') {
              list.push({ name: item.name, count: Number(item.count) || 0 });
            }
          }
        } else if (data.categories && typeof data.categories === 'object') {
          for (const [name, value] of Object.entries(data.categories)) {
            list.push({
              name,
              count: Array.isArray(value) ? value.length : Number(value) || 0,
            });
          }
        }
        setCategories(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = categories.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="flex h-full w-full flex-col bg-background text-foreground overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          {onOpenSidebar ? (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Open sidebar"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border text-muted-foreground hover:text-foreground lg:hidden"
            >
              <Menu size={18} />
            </button>
          ) : null}
          <div>
            <h1 className="text-base font-semibold tracking-tight">UI Component Collection</h1>
            <p className="text-xs text-muted-foreground">Browse MIT-licensed Galaxy UI presets.</p>
          </div>
        </div>
        <div className="relative w-full max-w-xs">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter categories..."
            className="w-full rounded-xl border border-border bg-background py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {loading ? (
          <p className="text-xs text-muted-foreground">Loading collection...</p>
        ) : filtered.length === 0 ? (
          <p className="text-xs text-muted-foreground">No matching categories found.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((category) => (
              <div
                key={category.name}
                className="rounded-2xl border border-border bg-card p-4 shadow-xs"
              >
                <div className="text-sm font-semibold capitalize">{category.name}</div>
                {category.count > 0 ? (
                  <div className="mt-1 text-xs text-muted-foreground">{category.count} items</div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default GalaxyCollectionPage;
