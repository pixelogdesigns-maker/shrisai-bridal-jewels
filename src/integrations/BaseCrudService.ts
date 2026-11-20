/**
 * BaseCrudService - Shim that replaces @wix/codegen-framework-packages
 * Maps the old Wix Vibe CMS calls to the Wix Stores SDK (wixClient)
 */
import wixClient from '@/wixClient';
import type { Products, ShopbyCategory } from '@/entities';
import categoryMap from './categoryMap.json';


// ─── Map a Wix CMS Category ──────────────────────────────────────────────────
function parseWixImageUrl(wixUrl: string): string {
  if (!wixUrl) return '';
  if (wixUrl.startsWith('wix:image://v1/')) {
    const id = wixUrl.split('/')[3]; 
    return `https://static.wixstatic.com/media/${id}`;
  }
  return wixUrl;
}

function mapWixCategory(c: any): ShopbyCategory {
  return {
    _id: c._id ?? '',
    categoryName: c.data?.categoryName ?? c.categoryName ?? '',
    categoryImage: parseWixImageUrl(c.data?.categoryImage ?? c.categoryImage ?? ''),
    slug: c.data?.slug ?? c.slug ?? '',
    displayOrder: c.data?.displayOrder ?? c.displayOrder ?? 0,
  };
}

// ─── Category lookup (Wix Stores Categories API) ─────────────────────────────
// Each product's `collectionIds` holds the IDs of the Wix Stores categories it
// belongs to, so we only need a categoryId -> name map.
const STORES_TREE = { appNamespace: '@wix/stores' } as const;
const CACHE_MS = 60_000;

type CategoryLookup = Record<string, string>; // categoryId -> name

let cachedLookup: CategoryLookup | null = null;
let lastCategoryFetch = 0;
let inflightLookup: Promise<CategoryLookup> | null = null;

async function buildCategoryLookup(): Promise<CategoryLookup> {
  const names: CategoryLookup = {};
  let page = await wixClient.categories
    .queryCategories({ treeReference: STORES_TREE })
    .eq('visible', true)
    .limit(100)
    .find();
  const add = (items: any[]) => items.forEach((c) => { if (c._id && c.name) names[c._id] = c.name; });
  add(page.items);
  while (page.hasNext()) {
    page = await page.next();
    add(page.items);
  }
  return names;
}

async function getCategoryLookup(): Promise<CategoryLookup> {
  const now = Date.now();
  if (cachedLookup && now - lastCategoryFetch < CACHE_MS) return cachedLookup;
  if (inflightLookup) return inflightLookup;
  inflightLookup = buildCategoryLookup()
    .then((lookup) => {
      cachedLookup = lookup;
      lastCategoryFetch = Date.now();
      return lookup;
    })
    .catch((error) => {
      console.warn('Failed to load category lookup from Wix:', error);
      return cachedLookup ?? {};
    })
    .finally(() => { inflightLookup = null; });
  return inflightLookup;
}

// ─── Product list (all pages, cached) ────────────────────────────────────────
let cachedProducts: any[] | null = null;
let lastProductFetch = 0;
let inflightProducts: Promise<any[]> | null = null;

async function fetchAllProducts(): Promise<any[]> {
  const now = Date.now();
  if (cachedProducts && now - lastProductFetch < CACHE_MS) return cachedProducts;
  if (inflightProducts) return inflightProducts;
  inflightProducts = (async () => {
    const all: any[] = [];
    // Wix returns max 100 per page — keep paging so products beyond 100 aren't lost
    let page = await wixClient.products.queryProducts().limit(100).find();
    all.push(...page.items);
    while (page.hasNext()) {
      page = await page.next();
      all.push(...page.items);
    }
    cachedProducts = all;
    lastProductFetch = Date.now();
    return all;
  })().finally(() => { inflightProducts = null; });
  return inflightProducts;
}

// ─── Map a Wix Stores product to the old Products entity shape ───────────────
function mapWixProduct(p: any, lookup?: CategoryLookup): Products {
  const media = p.media?.items ?? [];
  const mainImage = media[0]?.image?.url ?? p.media?.mainMedia?.image?.url ?? '';
  const gallery = media.slice(1).map((m: any) => m.image?.url ?? '');

  const priceOriginal = p.price?.price ?? 0;
  const priceDiscounted = p.price?.discountedPrice ?? priceOriginal;
  const hasDiscount = priceDiscounted < priceOriginal;

  // Resolve category name(s) from the product's category IDs (collectionIds),
  // falling back to the old SKU -> category JSON. No more falling back
  //    to the product name (that caused wrong/accidental category matches).
  const fromCollections = (p.collectionIds || [])
    .map((id: string) => lookup?.[id])
    .filter(Boolean) as string[];
  const fromSku = p.sku && (categoryMap as any)[p.sku] ? [String((categoryMap as any)[p.sku]).trim()] : [];

  const matchedCategories = Array.from(
    new Set(fromCollections.map((n) => n.trim()))
  );
  const categoryNames = (matchedCategories.length > 0 ? matchedCategories : fromSku).join(', ');

  return {
    _id: p._id ?? '',
    itemName: p.name ?? '',
    itemImage: mainImage,
    itemDescription: p.description ?? '',
    ourPrice: priceDiscounted,
    mrp: priceOriginal,
    itemPrice: priceOriginal,
    enableDiscount: hasDiscount,
    isBestSeller: [p.ribbon, ...(p.ribbons ?? []), ...(p.additionalRibbons ?? [])].some((r: any) => {
      if (!r) return false;
      const text = (typeof r === 'string' ? r : (r.text || r.name || '')).toLowerCase();
      return text.includes('best seller') || text.includes('bestseller');
    }),
    newArrival: [p.ribbon, ...(p.ribbons ?? []), ...(p.additionalRibbons ?? [])].some((r: any) => {
      if (!r) return false;
      const text = (typeof r === 'string' ? r : (r.text || r.name || '')).toLowerCase();
      return text.includes('new');
    }),
    category: categoryNames,
    skuCode: p.sku ?? '',
    stockQuantity: p.stock?.quantity ?? (p.stock?.inStock ? 999 : 0),
    enableInventoryTracking: p.stock?.trackInventory ?? false,
    productGallery: gallery[0] ?? '',
    productGallery2: gallery[1] ?? '',
    productGallery3: gallery[2] ?? '',
    productGallery4: gallery[3] ?? '',
    productGallery5: gallery[4] ?? '',
    isAvailable: p.stock?.inStock ?? true,
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────
export const BaseCrudService = {
  /**
   * Fetch all items from a collection.
   * Supports 'jewelleryproducts' and 'jewellerycategories'.
   */
  getAll: async <T>(
    collectionId: string,
    filters?: Record<string, any>,
    options: { limit?: number; skip?: number } = {}
  ): Promise<{ items: T[]; hasNext: boolean }> => {
    if (collectionId === 'jewellerycategories') {
      try {
        const result = await wixClient.categories.queryCategories({
          treeReference: { appNamespace: '@wix/stores' }
        }).eq('visible', true).find();
        
        const sortedItems = [...result.items].sort((a, b) => (a.parentCategory?.index ?? 0) - (b.parentCategory?.index ?? 0));
        const items = sortedItems.map((c, index) => ({
          _id: c._id ?? '',
          categoryName: c.name ?? '',
          categoryImage: parseWixImageUrl(c.image ?? (c as any).media?.mainMedia?.image?.url ?? ''),
          slug: c.slug ?? '',
          displayOrder: index + 1,
        })) as unknown as T[];
        return { items, hasNext: false };
      } catch (e) {
        console.error('Failed to query categories in BaseCrudService:', e);
        return { items: [], hasNext: false };
      }
    }
    if (collectionId === 'rentbycategory') {
      const res = await wixClient.items.query('rentbycategory').find();
      const items = res.items.map(i => {
        const d = { ...i };
        if (d.categoryImage) d.categoryImage = parseWixImageUrl(d.categoryImage);
        return d;
      }) as unknown as T[];
      return { items, hasNext: false };
    }
    if (collectionId === 'rentalproducts') {
      const res = await wixClient.items.query('rentalproducts').find();
      const items = res.items.map(i => {
        const d = { ...i };
        if (d.image) d.image = parseWixImageUrl(d.image);
        if (d.productGallery) d.productGallery = parseWixImageUrl(d.productGallery);
        if (d.productGallery2) d.productGallery2 = parseWixImageUrl(d.productGallery2);
        if (d.productGallery3) d.productGallery3 = parseWixImageUrl(d.productGallery3);
        if (d.productGallery4) d.productGallery4 = parseWixImageUrl(d.productGallery4);
        if (d.productGallery5) d.productGallery5 = parseWixImageUrl(d.productGallery5);
        return d;
      }) as unknown as T[];
      return { items, hasNext: false };
    }

    if (collectionId === 'jewelleryproducts') {
      const [categoryLookup, allProducts] = await Promise.all([getCategoryLookup(), fetchAllProducts()]);
      const skip = options.skip ?? 0;
      const limit = options.limit ?? allProducts.length;
      const page = allProducts.slice(skip, skip + limit);
      const items = page.map(p => mapWixProduct(p, categoryLookup)) as unknown as T[];
      return { items, hasNext: skip + limit < allProducts.length };
    }

    try {
      const res = await wixClient.items.query(collectionId).find();
      const items = res.items.map(i => ({ ...i })) as unknown as T[];
      return { items, hasNext: false };
    } catch (error) {
      console.warn(`BaseCrudService.getAll: unknown/failed collection "${collectionId}"`, error);
      return { items: [], hasNext: false };
    }
  },

  /**
   * Fetch a single item by ID.
   */
  getById: async <T>(collectionId: string, id: string): Promise<T | null> => {
    if (collectionId === 'jewelleryproducts') {
      const categoryLookup = await getCategoryLookup();
      const result = await wixClient.products.getProduct(id);
      const product = result?.product || result;
      return mapWixProduct(product, categoryLookup) as unknown as T;
    }
    if (collectionId === 'rentalproducts') {
      const res = await wixClient.items.query('rentalproducts').eq('_id', id).find();
      const item = res.items[0];
      if (item) {
        const d = { ...item };
        if (d.image) d.image = parseWixImageUrl(d.image);
        if (d.productGallery) d.productGallery = parseWixImageUrl(d.productGallery);
        if (d.productGallery2) d.productGallery2 = parseWixImageUrl(d.productGallery2);
        if (d.productGallery3) d.productGallery3 = parseWixImageUrl(d.productGallery3);
        if (d.productGallery4) d.productGallery4 = parseWixImageUrl(d.productGallery4);
        if (d.productGallery5) d.productGallery5 = parseWixImageUrl(d.productGallery5);
        return d as unknown as T;
      }
      return null;
    }
    try {
      const res = await wixClient.items.query(collectionId).eq('_id', id).find();
      const item = res.items[0];
      if (item) return { ...item } as unknown as T;
      return null;
    } catch (error) {
      console.warn(`BaseCrudService.getById: unknown/failed collection "${collectionId}"`, error);
      return null;
    }
  },

  /**
   * Create a new item (e.g. contact enquiry) — no-op shim for now.
   */
  create: async <T>(_collectionId: string, _data: Partial<T>): Promise<T | null> => {
    console.warn('BaseCrudService.create: not implemented in headless mode');
    return null;
  },
};
