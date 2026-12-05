import { WalletPage } from '@web/storefront/WalletPage';

/** The wallet page itself is shared with the shop, so both stay identical. */
export function WalletRoute() {
  return (
    <div className="pay-page pay-page--wallet">
      <WalletPage />
    </div>
  );
}
