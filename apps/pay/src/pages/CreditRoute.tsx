import { useNavigate } from 'react-router-dom';
import { CreditDashboard } from '@web/storefront/CreditDashboard';
import '@web/storefront/credit-page.css';

/** Credit file, ICS report, cheques and installment receipts (shared with the shop). */
export function CreditRoute() {
  const navigate = useNavigate();
  return (
    <div className="pay-page credit-page">
      <div className="pay-page__head">
        <div>
          <span className="pay-eyebrow">اعتبار، چک و اقساط</span>
          <h1>پروندهٔ اعتباری</h1>
          <p>وضعیت اعتبار، چک‌ها، سررسیدها، رسید اقساط و گزارش اعتبارسنجی خود را این‌جا مدیریت کنید.</p>
        </div>
      </div>
      <CreditDashboard onBack={() => navigate('/dashboard')} />
    </div>
  );
}
