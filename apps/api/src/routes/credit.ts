import {
  type ChequePlanDashboardDTO,
  creditChequeWriteSchema,
  creditApplicationWriteSchema,
  installmentReceiptWriteSchema,
  planChequeDueDate,
  firstChequeSubmissionDeadline,
  formatMoney,
  formatPersianDueDate,
} from '@tamas/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { db, schema } from '../db/client.js';
import { badRequest, notFound } from '../lib/errors.js';
import { registerOrderCheque } from '../services/credit-cheques.js';
import { toCreditReportSnapshotDTO } from '../services/credit-reports.js';
import { buildInstallmentOrderDTO, resolveInstallmentDueDate, toInstallmentReceiptDTO } from '../services/installment-receipts.js';
import { claimPrivateFile } from '../services/private-files.js';
import { latestCreditApplication, storeCreditReport, submitCreditApplication, toCreditApplicationDTO } from '../services/credit-applications.js';
import { creditStanding } from '../services/credit-standing.js';
import { customerChequePlanOrders } from '../services/cheque-plan.js';
import { getChequePlanConfig } from '../services/cheque-plan-config.js';
import { chequePlanRefusal, chequePlanStanding } from '../services/cheque-plan-state.js';

const routes: FastifyPluginAsync = async (app) => {
  // Uploading an official ICS24 report always creates a new snapshot. Previous
  // snapshots remain untouched so the customer's credit history is auditable.
  app.post('/credit/reports/upload', { preHandler: [app.requireUser] }, async (req, reply) => {
    if (!req.isMultipart()) throw badRequest('فایل گزارش باید با فرمت multipart ارسال شود.');
    const part = await req.file();
    if (!part) throw badRequest('فایل PDF گزارش اعتبارسنجی دریافت نشد.');
    const buffer = await part.toBuffer();
    const result = await storeCreditReport(req.currentUser!, { buffer, filename: part.filename, mimeType: part.mimetype });
    return reply.send({ ok: true, ...result });
  });

  // Get current user's credit application status
  app.get('/credit/my-application', { preHandler: [app.requireUser] }, async (req, reply) => {
    const existing = await latestCreditApplication(req.currentUser!.id);
    return reply.send({ ok: true, application: existing ? toCreditApplicationDTO(existing) : null });
  });

  // Get full Credit Dashboard (metrics, cheques, notifications)
  app.get('/credit/dashboard', { preHandler: [app.requireUser] }, async (req, reply) => {
    const user = req.currentUser!;
    const [appRecord] = await db
      .select()
      .from(schema.creditApplications)
      .where(eq(schema.creditApplications.userId, user.id))
      .orderBy(desc(schema.creditApplications.createdAt))
      .limit(1);

    const chequesList = await db
      .select()
      .from(schema.creditCheques)
      .where(eq(schema.creditCheques.userId, user.id))
      .orderBy(desc(schema.creditCheques.createdAt));

    const receiptList = await db
      .select()
      .from(schema.installmentReceipts)
      .where(eq(schema.installmentReceipts.userId, user.id))
      .orderBy(desc(schema.installmentReceipts.submittedAt));

    const creditReportRows = await db
      .select()
      .from(schema.creditReportSnapshots)
      .where(eq(schema.creditReportSnapshots.userId, user.id))
      .orderBy(desc(schema.creditReportSnapshots.createdAt));

    const customerOrders = await db
      .select({
        id: schema.orders.id,
        orderCode: schema.orders.orderCode,
        createdAt: schema.orders.createdAt,
        status: schema.orders.status,
        paymentPlan: schema.orders.paymentPlan,
      })
      .from(schema.orders)
      .where(and(eq(schema.orders.userId, user.id), isNull(schema.orders.deletedAt)))
      .orderBy(desc(schema.orders.createdAt));

    const applicationDTO = appRecord
      ? {
          id: appRecord.id,
          userId: appRecord.userId,
          nationalId: appRecord.nationalId,
          businessType: appRecord.businessType,
          nationalCardUrl: appRecord.nationalCardUrl,
          businessDocsUrl: appRecord.businessDocsUrl,
          checkImageUrl: appRecord.checkImageUrl,
          bankStatementUrl: appRecord.bankStatementUrl,
          referralInfo: appRecord.referralInfo,
          status: appRecord.status,
          rejectionReason: appRecord.rejectionReason,
          adminCreditScore: appRecord.adminCreditScore,
          assignedCreditLimit: Number(appRecord.assignedCreditLimit),
          internalNotes: appRecord.internalNotes,
          createdAt: appRecord.createdAt.toISOString(),
          updatedAt: appRecord.updatedAt.toISOString(),
        }
      : null;

    const totalCreditLimit = applicationDTO?.status === 'active' ? applicationDTO.assignedCreditLimit : 0;
    
    // Used credit: cheques not yet cleared plus unpaid credit orders without cheques yet —
    // the same figure checkout holds a credit order against.
    const standing = await creditStanding(db, user.id);
    const usedCredit = standing.used;
    const remainingCredit = Math.max(0, totalCreditLimit - usedCredit);

    // Build notifications & reminders for cheques
    const notifications: Array<{
      id: string;
      type: 'due_soon' | 'due_today' | 'overdue' | 'bounced' | 'general';
      title: string;
      message: string;
      daysLeft: number;
      chequeNumber: string;
      amount: number;
      dueDate: string;
      severity: 'info' | 'warning' | 'danger';
    }> = [];

    const now = new Date();
    now.setHours(0, 0, 0, 0);

    for (const cheque of chequesList) {
      const amt = Number(cheque.amount);
      const amtText = formatMoney(amt);

      if (cheque.status === 'bounced') {
        notifications.push({
          id: `notif-bounced-${cheque.id}`,
          type: 'bounced',
          title: '⚠️ چک برگشتی نیازمند پیگیری',
          message: `چک شماره ${cheque.chequeNumber} بانک ${cheque.bankName} به مبلغ ${amtText} برگشت خورده است. لطفاً نسبت به تسویه سریع‌تر اقدام نمایید.`,
          daysLeft: -1,
          chequeNumber: cheque.chequeNumber,
          amount: amt,
          dueDate: cheque.dueDate,
          severity: 'danger',
        });
      } else if (cheque.status === 'pending') {
        // Try parsing due date
        let dueTime = new Date(cheque.dueDate).getTime();
        if (isNaN(dueTime)) {
          // If Jalali string like 1403/08/15, set approximate timestamp or estimate
          dueTime = Date.now() + 86400000 * 3;
        }
        const diffDays = Math.ceil((dueTime - now.getTime()) / (1000 * 60 * 60 * 24));

        if (diffDays < 0) {
          notifications.push({
            id: `notif-overdue-${cheque.id}`,
            type: 'overdue',
            title: '🔴 سررسید چک گذشته است',
            message: `چک شماره ${cheque.chequeNumber} (${cheque.bankName}) به مبلغ ${amtText} در تاریخ ${cheque.dueDate} سررسید شده است.`,
            daysLeft: diffDays,
            chequeNumber: cheque.chequeNumber,
            amount: amt,
            dueDate: cheque.dueDate,
            severity: 'danger',
          });
        } else if (diffDays === 0) {
          notifications.push({
            id: `notif-today-${cheque.id}`,
            type: 'due_today',
            title: '🔔 سررسید چک امروز است',
            message: `امروز سررسید چک شماره ${cheque.chequeNumber} به مبلغ ${amtText} در بانک ${cheque.bankName} می‌باشد.`,
            daysLeft: 0,
            chequeNumber: cheque.chequeNumber,
            amount: amt,
            dueDate: cheque.dueDate,
            severity: 'warning',
          });
        } else if (diffDays <= 7) {
          notifications.push({
            id: `notif-soon-${cheque.id}`,
            type: 'due_soon',
            title: '⏰ یادآوری سررسید چک',
            message: `${diffDays} روز تا سررسید چک شماره ${cheque.chequeNumber} (${cheque.bankName}) به مبلغ ${amtText} باقی مانده است.`,
            daysLeft: diffDays,
            chequeNumber: cheque.chequeNumber,
            amount: amt,
            dueDate: cheque.dueDate,
            severity: 'info',
          });
        }
      }
    }

    const chequesDTO = chequesList.map((c) => ({
      id: c.id,
      userId: c.userId,
      creditApplicationId: c.creditApplicationId,
      orderId: c.orderId,
      chequeNumber: c.chequeNumber,
      bankName: c.bankName,
      accountHolder: c.accountHolder,
      amount: Number(c.amount),
      dueDate: c.dueDate,
      status: c.status,
      imageUrl: c.imageUrl,
      notes: c.notes,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    }));

    const chequePlanOrderList = await customerChequePlanOrders(user.id);
    const chequeOrders = customerOrders.flatMap((order) => {
      const plan = order.paymentPlan;
      if (order.status === 'cancelled' || plan?.kind !== 'cheque') return [];
      const registeredCount = chequesList.filter((cheque) => cheque.orderId === order.id).length;
      const schedule = plan.schedule.flatMap((item, index) => {
        if (item.amount == null || item.amount <= 0) return [];
        const dueDate = item.dueDate ?? planChequeDueDate(order.createdAt, index, plan);
        return [{
          index,
          amount: item.amount,
          dueDate,
          dueLabel: formatPersianDueDate(dueDate),
          registered: index < registeredCount,
        }];
      });
      const nextInstallment = schedule.find((item) => !item.registered) ?? null;
      const submissionDeadline = firstChequeSubmissionDeadline(order.createdAt);
      const firstChequeExpired = registeredCount === 0 && Date.now() > submissionDeadline.getTime();
      // On the phone cheque plan the cash part and fee are paid before the cheque.
      const upfrontUnpaid = chequePlanOrderList.some((item) => item.orderId === order.id && !item.readiness.upfrontPaid);
      return [{
        orderId: order.id,
        orderCode: order.orderCode,
        createdAt: order.createdAt.toISOString(),
        submissionDeadline: submissionDeadline.toISOString(),
        canSubmitNextCheque: Boolean(nextInstallment) && !firstChequeExpired && !upfrontUnpaid,
        blockedReason: firstChequeExpired
          ? 'مهلت پنج‌روزه ثبت چک اول این سفارش پایان یافته است.'
          : upfrontUnpaid ? 'اول هزینهٔ خدمات و مبلغ نقدی این سفارش را بپردازید.'
          : nextInstallment ? null : 'همه چک‌های این سفارش ثبت شده‌اند.',
        schedule,
        nextInstallment,
      }];
    });

    const installmentOrders = customerOrders.flatMap((order) => {
      if (order.status === 'cancelled') return [];
      const item = buildInstallmentOrderDTO(order, receiptList);
      return item ? [item] : [];
    });

    const creditReports = creditReportRows.map((row) => toCreditReportSnapshotDTO(row));
    const currentCreditReport = creditReports.find((report) => !report.isExpired && report.extractionStatus === 'parsed') ?? null;

    installmentOrders.forEach((order) => {
      order.schedule.forEach((item) => {
        if (!item.isDue || (item.receipt && item.receipt.status !== 'rejected')) return;
        notifications.unshift({
          id: `receipt-${order.orderId}-${item.index}`,
          type: 'general',
          title: item.receipt?.status === 'rejected' ? 'رسید قسط رد شده است' : 'رسید قسط بارگذاری نشده است',
          message: `رسید قسط سفارش ${order.orderCode} به مبلغ ${formatMoney(item.amount)} را بارگذاری کنید.${item.receipt?.rejectionReason ? ` علت رد: ${item.receipt.rejectionReason}` : ''}`,
          daysLeft: item.isOverdue ? -1 : 0,
          chequeNumber: order.orderCode,
          amount: item.amount,
          dueDate: item.dueDate,
          severity: item.isOverdue ? 'danger' : 'warning',
        });
      });
    });

    const [planConfig, planStanding] = await Promise.all([getChequePlanConfig(), chequePlanStanding(db, user.id)]);
    const chequePlan: ChequePlanDashboardDTO = {
      enabled: planConfig.enabled,
      limit: planStanding.access?.limit ?? 0,
      days: planStanding.access?.days ?? planConfig.defaultDays,
      refusal: chequePlanRefusal(planStanding),
      orders: chequePlanOrderList,
    };

    return reply.send({
      ok: true,
      application: applicationDTO,
      chequePlan,
      totalCreditLimit,
      usedCredit,
      remainingCredit,
      cheques: chequesDTO,
      chequeOrders,
      installmentOrders,
      notifications,
      creditReports,
      currentCreditReport,
      creditReportRequired: currentCreditReport === null,
    });
  });

  app.post('/credit/installments/:orderId/:installmentIndex/receipt', { preHandler: [app.requireUser] }, async (req, reply) => {
    const user = req.currentUser!;
    const { orderId: orderParam, installmentIndex: indexParam } = req.params as { orderId: string; installmentIndex: string };
    const orderId = Number(orderParam);
    const installmentIndex = Number(indexParam);
    if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(installmentIndex) || installmentIndex < 0) {
      throw badRequest('شناسه سفارش یا قسط معتبر نیست.');
    }
    const body = installmentReceiptWriteSchema.parse(req.body);
    body.receiptUrl = await claimPrivateFile(body.receiptUrl, user.id, 'payment');
    const { order, installment, saved } = await db.transaction(async (tx) => {
      const [order] = await tx.select().from(schema.orders).where(and(
        eq(schema.orders.id, orderId),
        eq(schema.orders.userId, user.id),
        isNull(schema.orders.deletedAt),
      )).for('update').limit(1);
      if (!order || order.status === 'cancelled') throw notFound('سفارش قسطی یافت نشد.');
      const plan = order.paymentPlan;
      if (!plan || (plan.kind !== 'cheque' && plan.kind !== 'daily')) throw badRequest('این سفارش پرداخت قسطی ندارد.');
      const installment = plan.schedule[installmentIndex];
      const dueDate = installment ? resolveInstallmentDueDate(order.createdAt, plan, installmentIndex) : null;
      if (!installment || !dueDate || installment.amount == null || installment.amount <= 0) throw badRequest('قسط انتخاب‌شده معتبر نیست.');

      const now = new Date();
      const [saved] = await tx.insert(schema.installmentReceipts).values({
        orderId,
        userId: user.id,
        installmentIndex,
        amount: installment.amount,
        dueDate,
        receiptUrl: body.receiptUrl,
        trackingCode: body.trackingCode || null,
        note: body.note || null,
        status: 'pending',
        rejectionReason: null,
        submittedAt: now,
        reviewedAt: null,
        reviewedBy: null,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: [schema.installmentReceipts.orderId, schema.installmentReceipts.installmentIndex],
        set: {
          receiptUrl: body.receiptUrl,
          trackingCode: body.trackingCode || null,
          note: body.note || null,
          status: 'pending',
          rejectionReason: null,
          submittedAt: now,
          reviewedAt: null,
          reviewedBy: null,
          updatedAt: now,
        },
      }).returning();
      if (!saved) throw badRequest('ثبت رسید انجام نشد.');
      return { order, installment, saved };
    });

    const { sendTelegramNotification } = await import('../services/telegram.js');
    void sendTelegramNotification('payment.info_submitted', {
      title: '🧾 رسید قسط جدید',
      fields: [
        { label: 'سفارش', value: order.orderCode },
        { label: 'مشتری', value: order.customerName },
        { label: 'قسط', value: installmentIndex + 1 },
        { label: 'مبلغ', value: formatMoney(installment.amount) },
        { label: 'سررسید', value: installment.dueLabel },
        { label: 'شماره پیگیری', value: body.trackingCode || undefined },
      ],
    }).catch((err) => req.log.error({ err }, 'failed to notify admin about installment receipt'));

    return reply.send({ ok: true, receipt: toInstallmentReceiptDTO(saved), message: 'رسید قسط برای بررسی ثبت شد.' });
  });

  // Buyer submits a new cheque
  app.post('/credit/cheques', { preHandler: [app.requireUser] }, async (req, reply) => {
    const user = req.currentUser!;
    const body = creditChequeWriteSchema.parse(req.body);

    const { cheque: inserted, order } = await registerOrderCheque(user.id, body);

    const { sendTelegramNotification } = await import('../services/telegram.js');
    void sendTelegramNotification('credit.cheque_submitted', {
      title: '🧾 چک اعتباری جدید',
      fields: [
        { label: 'کاربر', value: [user.name, user.lastName].filter(Boolean).join(' ') || user.phone },
        { label: 'تلفن', value: user.phone },
        { label: 'شماره چک', value: inserted.chequeNumber },
        { label: 'سفارش', value: order.orderCode },
        { label: 'بانک', value: inserted.bankName },
        { label: 'مبلغ', value: `${Number(inserted.amount).toLocaleString('fa-IR')} تومان` },
        { label: 'سررسید', value: inserted.dueDate },
      ],
    }).catch((err) => req.log.error({ err }, 'failed to send Telegram cheque notification'));

    return reply.send({
      ok: true,
      cheque: {
        id: inserted.id,
        userId: inserted.userId,
        creditApplicationId: inserted.creditApplicationId,
        orderId: inserted.orderId,
        chequeNumber: inserted.chequeNumber,
        bankName: inserted.bankName,
        accountHolder: inserted.accountHolder,
        amount: Number(inserted.amount),
        dueDate: inserted.dueDate,
        status: inserted.status,
        imageUrl: inserted.imageUrl,
        notes: inserted.notes,
        createdAt: inserted.createdAt.toISOString(),
        updatedAt: inserted.updatedAt.toISOString(),
      },
    });
  });

  // Submit or update credit application
  app.post('/credit/apply', { preHandler: [app.requireUser] }, async (req, reply) => {
    const body = creditApplicationWriteSchema.parse(req.body);
    const application = await submitCreditApplication(req.currentUser!, body, req.log);
    return reply.send({ ok: true, application });
  });
};

export default routes;

