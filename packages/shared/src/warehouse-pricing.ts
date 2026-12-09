import { roundSupplierSalePrice } from './money.js';
import type { Warehouse } from './schemas.js';

type WarehouseStock = { kermanStock: number; tehranStock: number };

export function hasWarehousePriceDifference(product: WarehouseStock): boolean {
  return product.kermanStock > 0 && product.tehranStock > 0;
}

export function warehouseUnitPrice(price: number, product: WarehouseStock, warehouse?: Warehouse): number {
  if (price <= 0 || warehouse !== 'kerman' || !hasWarehousePriceDifference(product)) return price;

  const markup = price / 100;
  const markedUp = price + markup;
  // Use a finer price step when 100,000 toman would erase or more than double the premium.
  const rounded = [roundSupplierSalePrice(markedUp), Math.round((markedUp + 1) / 1_000) * 1_000 - 1]
    .find((amount) => amount > price && amount <= price + 2 * markup);
  return rounded ?? Math.max(price + 1, Math.round(markedUp));
}
