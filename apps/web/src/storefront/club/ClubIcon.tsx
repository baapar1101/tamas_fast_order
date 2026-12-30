import type { LoyaltyTierId } from '@tamas/shared';
import './club-price.css';

export type ClubIconName = `level-${LoyaltyTierId}` | 'gift' | 'trophy' | 'calendar' | 'money-bag' | 'chart';

/** The club's own pictures. Always beside words that say the same, so hidden from screen readers. */
export function ClubIcon({ name }: { name: ClubIconName }) {
  return <img className="club-icon" src={`/assets/club/${name}.webp`} alt="" width={144} height={144} decoding="async" draggable={false} />;
}

export const LevelIcon = ({ level }: { level: LoyaltyTierId }) => <ClubIcon name={`level-${level}`} />;
