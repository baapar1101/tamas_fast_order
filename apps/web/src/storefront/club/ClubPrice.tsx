import { Link } from 'react-router-dom';
import { LOYALTY_CLUB_PATH, type LoyaltyProductPrice } from '@tamas/shared';
import { CLUB_EMOJI } from './club';
import './club-price.css';

const percent = (value: number) => value.toLocaleString('fa-IR', { maximumFractionDigits: 2 });

/** «قیمت VIP · ۳٪» on a product whose price is the member's own. */
export function ClubBadge({ club }: { club?: LoyaltyProductPrice }) {
  if (!club) return null;
  return <span className="sell-badge club-badge"><span aria-hidden="true">{CLUB_EMOJI[club.tier]}</span> قیمت {club.label} · {percent(club.percent)}٪</span>;
}

/** The same on the product page, saying where the price comes from. */
export function ClubPriceNote({ club }: { club?: LoyaltyProductPrice }) {
  if (!club) return null;
  return (
    <Link to={LOYALTY_CLUB_PATH} className="club-price-note">
      <span aria-hidden="true">{CLUB_EMOJI[club.tier]}</span>
      قیمت اختصاصی سطح {club.label} باشگاه مشتریان: {percent(club.percent)}٪ تخفیف، بدون کد
    </Link>
  );
}
