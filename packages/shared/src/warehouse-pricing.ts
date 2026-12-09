import type { Warehouse } from './schemas.js';

type WarehouseStock = { kermanStock: number; tehranStock: number };

export function hasWarehousePriceDifference(product: WarehouseStock): boolean {
  return product.kermanStock > 0 && product.tehranStock > 0;
}

export function warehouseUnitPrice(price: number, product: WarehouseStock, warehouse?: Warehouse): number {
  return warehouse === 'kerman' && hasWarehousePriceDifference(product)
    ? Math.round(price * 101 / 100)
    : price;
}
