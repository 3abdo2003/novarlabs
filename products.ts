import { peptides as catalogPeptides } from './data/catalog.js';

export interface Product {
  slug: string;
  name: string;
  series: string;
  priceEG: string;
  priceWorldwide: string;
  image: string;
  shortDescription: string;
  description: string;
  size: string;
  sizesEG?: { size: string; price: string }[];
  sizesWorldwide?: { size: string; price: string }[];
}

export function parsePrice(value: string | undefined | null): number | null {
  if (!value) return null;
  // Remove commas and any whitespace, then find the first number
  const match = value.replace(/,/g, '').replace(/\s/g, '').match(/(\d+(\.\d+)?)/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

export const peptides: Product[] = catalogPeptides;

export const findPeptideBySlug = (slug: string): Product | undefined =>
  peptides.find((p) => p.slug === slug);

export const findPeptideByName = (name: string): Product | undefined =>
  peptides.find((p) => p.name === name);
