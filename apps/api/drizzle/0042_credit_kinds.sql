-- Which kinds of Tamas Pay credit a customer may use: cheque plans, and plans without a cheque (weekly and day-based).
ALTER TABLE credit_applications ADD COLUMN allow_cheque boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE credit_applications ADD COLUMN allow_weekly boolean NOT NULL DEFAULT true;
