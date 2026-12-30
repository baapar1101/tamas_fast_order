import type { FastifyPluginAsync } from 'fastify';
import { eq, desc } from 'drizzle-orm';
import { creditApplicationAdminPatchSchema, creditManualGrantSchema, installmentReceiptReviewSchema } from '@tamas/shared';
import { db, schema } from '../../db/client.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { getPaymentHealthDashboard, toInstallmentReceiptDTO } from '../../services/installment-receipts.js';
import { toCreditReportSnapshotDTO } from '../../services/credit-reports.js';
import { grantManualCredit, toCreditApplicationDTO } from '../../services/credit-applications.js';
import { logAction } from '../../services/audit.js';
import { applyChequePlanChequeStatus } from '../../services/cheque-plan.js';
import { issueFirstPurchaseReward } from '../../services/discounts.js';

export const adminCreditRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_users'));

  app.get('/admin/credit-payment-health', async (_req, reply) => {
    return reply.send({ ok: true, ...(await getPaymentHealthDashboard()) });
  });

  app.get('/admin/credit-reports', async (_req, reply) => {
    const rows = await db.select({
      report: schema.creditReportSnapshots,
      userName: schema.users.name,
      userLastName: schema.users.lastName,
      userPhone: schema.users.phone,
      userStoreName: schema.users.storeName,
    })
      .from(schema.creditReportSnapshots)
      .innerJoin(schema.users, eq(schema.creditReportSnapshots.userId, schema.users.id))
      .orderBy(desc(schema.creditReportSnapshots.createdAt));

    return reply.send({
      ok: true,
      items: rows.map((row) => ({
        ...toCreditReportSnapshotDTO(row.report),
        userName: `${row.userName || ''} ${row.userLastName || ''}`.trim() || 'کاربر',
        userPhone: row.userPhone,
        userStoreName: row.userStoreName || '',
      })),
    });
  });

  app.patch('/admin/installment-receipts/:id', async (req, reply) => {
    const receiptId = Number((req.params as { id: string }).id);
    if (!Number.isInteger(receiptId) || receiptId <= 0) throw badRequest('شناسه رسید معتبر نیست.');
    const body = installmentReceiptReviewSchema.parse(req.body);
    const [existing] = await db.select().from(schema.installmentReceipts)
      .where(eq(schema.installmentReceipts.id, receiptId)).limit(1);
    if (!existing) throw notFound('رسید قسط یافت نشد.');
    if (body.status === 'rejected' && !body.rejectionReason?.trim()) throw badRequest('علت رد رسید را وارد کنید.');
    const [updated] = await db.update(schema.installmentReceipts).set({
      status: body.status,
      rejectionReason: body.status === 'rejected' ? body.rejectionReason : null,
      reviewedAt: new Date(),
      reviewedBy: req.currentUser!.id,
      updatedAt: new Date(),
    }).where(eq(schema.installmentReceipts.id, receiptId)).returning();
    if (!updated) throw notFound('رسید قسط یافت نشد.');

    const statusLabel = body.status === 'approved' ? 'تأیید شد' : body.status === 'rejected' ? 'رد شد' : 'در انتظار بررسی قرار گرفت';
    void import('../../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
      updated.userId,
      'credit.installment_receipt_status_changed',
      `🧾 رسید قسط ${statusLabel}`,
      `رسید قسط شماره ${(updated.installmentIndex + 1).toLocaleString('fa-IR')} شما ${statusLabel}.${updated.rejectionReason ? ` علت: ${updated.rejectionReason}` : ''}`,
    )).catch((err) => req.log.error({ err }, 'failed to notify customer about installment receipt review'));

    return reply.send({ ok: true, receipt: toInstallmentReceiptDTO(updated), message: `رسید ${statusLabel}.` });
  });

  // Get all credit applications for admin review
  app.get('/admin/credit-applications', async (_req, reply) => {
    const list = await db
      .select({
        id: schema.creditApplications.id,
        userId: schema.creditApplications.userId,
        userName: schema.users.name,
        userLastName: schema.users.lastName,
        userPhone: schema.users.phone,
        userStoreName: schema.users.storeName,
        nationalId: schema.creditApplications.nationalId,
        businessType: schema.creditApplications.businessType,
        nationalCardUrl: schema.creditApplications.nationalCardUrl,
        businessDocsUrl: schema.creditApplications.businessDocsUrl,
        checkImageUrl: schema.creditApplications.checkImageUrl,
        bankStatementUrl: schema.creditApplications.bankStatementUrl,
        referralInfo: schema.creditApplications.referralInfo,
        status: schema.creditApplications.status,
        rejectionReason: schema.creditApplications.rejectionReason,
        adminCreditScore: schema.creditApplications.adminCreditScore,
        assignedCreditLimit: schema.creditApplications.assignedCreditLimit,
        allowCheque: schema.creditApplications.allowCheque,
        allowWeekly: schema.creditApplications.allowWeekly,
        internalNotes: schema.creditApplications.internalNotes,
        createdAt: schema.creditApplications.createdAt,
        updatedAt: schema.creditApplications.updatedAt,
      })
      .from(schema.creditApplications)
      .innerJoin(schema.users, eq(schema.creditApplications.userId, schema.users.id))
      .orderBy(desc(schema.creditApplications.createdAt));

    const formatted = list.map((item) => ({
      id: item.id,
      userId: item.userId,
      userName: `${item.userName || ''} ${item.userLastName || ''}`.trim() || 'کاربر',
      userPhone: item.userPhone,
      userStoreName: item.userStoreName || '',
      nationalId: item.nationalId,
      businessType: item.businessType,
      nationalCardUrl: item.nationalCardUrl,
      businessDocsUrl: item.businessDocsUrl,
      checkImageUrl: item.checkImageUrl,
      bankStatementUrl: item.bankStatementUrl,
      referralInfo: item.referralInfo,
      status: item.status,
      rejectionReason: item.rejectionReason,
      adminCreditScore: item.adminCreditScore,
      assignedCreditLimit: Number(item.assignedCreditLimit),
      allowCheque: item.allowCheque,
      allowWeekly: item.allowWeekly,
      internalNotes: item.internalNotes,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    }));

    return reply.send({ ok: true, items: formatted });
  });

  // Admin update credit application status, limit, score, rejection notes
  app.patch('/admin/credit-applications/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const numericId = Number(id);
    if (isNaN(numericId)) throw badRequest('شناسه درخواست اعتباری معتبر نیست.');

    const body = creditApplicationAdminPatchSchema.parse(req.body);

    const [existing] = await db
      .select()
      .from(schema.creditApplications)
      .where(eq(schema.creditApplications.id, numericId))
      .limit(1);

    if (!existing) throw notFound('درخواست اعتباری یافت نشد.');

    const updates: Record<string, any> = {
      status: body.status,
      updatedAt: new Date(),
    };

    if (body.assignedCreditLimit !== undefined) updates.assignedCreditLimit = body.assignedCreditLimit;
    if (body.adminCreditScore !== undefined) updates.adminCreditScore = body.adminCreditScore;
    if (body.rejectionReason !== undefined) updates.rejectionReason = body.rejectionReason;
    if (body.internalNotes !== undefined) updates.internalNotes = body.internalNotes;

    const [updated] = await db
      .update(schema.creditApplications)
      .set(updates)
      .where(eq(schema.creditApplications.id, numericId))
      .returning();

    if (!updated) throw notFound('به‌روزرسانی پرونده اعتباری انجام نشد.');

    if (updated.status !== existing.status) {
      const { sendTelegramNotification } = await import('../../services/telegram.js');
      void sendTelegramNotification('credit.application_status_changed', {
        title: '💳 تغییر وضعیت اعتبار',
        fields: [
          { label: 'شناسه پرونده', value: updated.id },
          { label: 'وضعیت قبلی', value: existing.status },
          { label: 'وضعیت جدید', value: updated.status },
          { label: 'سقف اعتبار', value: Number(updated.assignedCreditLimit).toLocaleString('fa-IR') },
        ],
      }).catch((err) => req.log.error({ err }, 'failed to send Telegram credit status notification'));
      void import('../../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
        updated.userId,
        'credit.application_status_changed',
        '💳 وضعیت پرونده اعتباری تغییر کرد',
        `وضعیت پرونده اعتباری شما از «${existing.status}» به «${updated.status}» تغییر کرد.${updated.rejectionReason ? ` توضیحات: ${updated.rejectionReason}` : ''}`,
      )).catch((err) => req.log.error({ err }, 'failed to send customer Telegram credit status notification'));

      // Send SMS to user
      const [user] = await db
        .select({ phone: schema.users.phone, name: schema.users.name })
        .from(schema.users)
        .where(eq(schema.users.id, updated.userId))
        .limit(1);

      if (user && user.phone) {
        const { sendTemplatedSms } = await import('../../services/sms.js');
        const defaultTexts: Record<string, string> = {
          pending: `کاربر گرامی ${user.name || ''}، درخواست اعتباری شما در صف بررسی قرار گرفت.`,
          reviewing: `کاربر گرامی ${user.name || ''}، مدارک اعتباری شما در حال بررسی است.`,
          active: `کاربر گرامی ${user.name || ''}، درخواست اعتباری شما تایید شد.`,
          action_required: `کاربر گرامی ${user.name || ''}، درخواست اعتباری شما رد شد.`
        };
        const defaultText = defaultTexts[updated.status] || `کاربر گرامی ${user.name || ''}، وضعیت درخواست اعتباری شما تغییر کرد.`;
        
        void sendTemplatedSms(
          user.phone,
          `sms_template_credit_${updated.status}`,
          { name: user.name || 'کاربر', status: updated.status },
          defaultText
        ).catch(err => req.log.error({ err }, 'failed to send SMS'));
      }
    }

    return reply.send({
      ok: true,
      application: {
        id: updated.id,
        userId: updated.userId,
        nationalId: updated.nationalId,
        businessType: updated.businessType,
        nationalCardUrl: updated.nationalCardUrl,
        businessDocsUrl: updated.businessDocsUrl,
        checkImageUrl: updated.checkImageUrl,
        bankStatementUrl: updated.bankStatementUrl,
        referralInfo: updated.referralInfo,
        status: updated.status,
        rejectionReason: updated.rejectionReason,
        adminCreditScore: updated.adminCreditScore,
        assignedCreditLimit: Number(updated.assignedCreditLimit),
        internalNotes: updated.internalNotes,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  });

  // Admin grants Tamas Pay credit by hand (e.g. against a guarantee cheque held in the shop)
  app.post('/admin/credit-applications/manual', async (req, reply) => {
    const body = creditManualGrantSchema.parse(req.body);
    const actorId = req.currentUser!.id;
    const { application, user, previousStatus, created, accountApproved } = await grantManualCredit(body, actorId);
    await logAction(actorId, 'credit_manual_grant', 'credit_application', String(application.id), {
      userId: user.id,
      assignedCreditLimit: application.assignedCreditLimit,
      allowCheque: application.allowCheque,
      allowWeekly: application.allowWeekly,
      previousStatus,
      created,
      accountApproved,
    });
    if (accountApproved) {
      await logAction(actorId, 'update', 'user', user.phone, { isActive: true, reason: 'credit_manual_grant' });
      void import('../../services/sms.js').then(({ sendUserApprovedSms }) => sendUserApprovedSms(user.phone, user.name))
        .then((result) => {
          if (!result.ok) req.log.error({ error: result.error, userId: user.id }, 'failed to send user approval sms');
        })
        .catch((err) => req.log.error({ err, userId: user.id }, 'failed to send user approval sms'));
    }

    const limitText = Number(application.assignedCreditLimit).toLocaleString('fa-IR');
    const customerName = [user.name, user.lastName].filter(Boolean).join(' ') || user.phone;
    void import('../../services/telegram.js').then(({ sendTelegramNotification }) => sendTelegramNotification('credit.application_status_changed', {
      title: '💳 اعتبار دستی تماس پی',
      fields: [
        { label: 'مشتری', value: customerName },
        { label: 'تلفن', value: user.phone },
        { label: 'سقف اعتبار', value: `${limitText} تومان` },
        { label: 'خرید مجاز', value: [body.allowCheque && 'چکی', body.allowWeekly && 'هفتگی/مدت‌دار'].filter(Boolean).join('، ') },
        { label: 'تضمین', value: body.guaranteeNote },
        ...(accountApproved ? [{ label: 'حساب فروشگاه', value: 'همزمان تأیید شد' }] : []),
      ],
    })).catch((err) => req.log.error({ err }, 'failed to send Telegram manual credit notification'));

    if (previousStatus !== 'active') {
      void import('../../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
        user.id,
        'credit.application_status_changed',
        '💳 حساب تماس پی شما فعال شد',
        `پروندهٔ اعتباری شما تأیید شد و سقف اعتبار ${limitText} تومان برایتان فعال است.`,
      )).catch((err) => req.log.error({ err }, 'failed to notify customer about manual credit'));
      if (user.phone) {
        void import('../../services/sms.js').then(({ sendTemplatedSms }) => sendTemplatedSms(
          user.phone,
          'sms_template_credit_active',
          { name: user.name || 'کاربر', status: 'active' },
          `کاربر گرامی ${user.name || ''}، درخواست اعتباری شما تایید شد.`,
        )).catch((err) => req.log.error({ err }, 'failed to send manual credit SMS'));
      }
    }

    const fileMessage = created
      ? `پروندهٔ اعتباری ${customerName} با سقف ${limitText} تومان ساخته و فعال شد.`
      : `پروندهٔ اعتباری ${customerName} با سقف ${limitText} تومان فعال شد.`;
    return reply.send({
      ok: true,
      application: toCreditApplicationDTO(application),
      accountApproved,
      message: accountApproved ? `${fileMessage} حساب فروشگاه او هم تأیید شد.` : fileMessage,
    });
  });

  // Admin list all customer cheques
  app.get('/admin/credit-cheques', async (_req, reply) => {
    const list = await db
      .select({
        id: schema.creditCheques.id,
        userId: schema.creditCheques.userId,
        userName: schema.users.name,
        userLastName: schema.users.lastName,
        userPhone: schema.users.phone,
        userStoreName: schema.users.storeName,
        creditApplicationId: schema.creditCheques.creditApplicationId,
        orderId: schema.creditCheques.orderId,
        chequeNumber: schema.creditCheques.chequeNumber,
        bankName: schema.creditCheques.bankName,
        accountHolder: schema.creditCheques.accountHolder,
        amount: schema.creditCheques.amount,
        dueDate: schema.creditCheques.dueDate,
        status: schema.creditCheques.status,
        imageUrl: schema.creditCheques.imageUrl,
        notes: schema.creditCheques.notes,
        createdAt: schema.creditCheques.createdAt,
        updatedAt: schema.creditCheques.updatedAt,
      })
      .from(schema.creditCheques)
      .innerJoin(schema.users, eq(schema.creditCheques.userId, schema.users.id))
      .orderBy(desc(schema.creditCheques.createdAt));

    const formatted = list.map((item) => ({
      id: item.id,
      userId: item.userId,
      userName: `${item.userName || ''} ${item.userLastName || ''}`.trim() || 'کاربر',
      userPhone: item.userPhone,
      userStoreName: item.userStoreName || '',
      creditApplicationId: item.creditApplicationId,
      orderId: item.orderId,
      chequeNumber: item.chequeNumber,
      bankName: item.bankName,
      accountHolder: item.accountHolder,
      amount: Number(item.amount),
      dueDate: item.dueDate,
      status: item.status,
      imageUrl: item.imageUrl,
      notes: item.notes,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    }));

    return reply.send({ ok: true, items: formatted });
  });

  // Admin update cheque status (pending, passed, bounced, returned)
  app.patch('/admin/credit-cheques/:id/status', async (req, reply) => {
    const { id } = req.params as { id: string };
    const numericId = Number(id);
    if (isNaN(numericId)) throw badRequest('شناسه چک معتبر نیست.');

    const body = req.body as { status: 'pending' | 'passed' | 'bounced' | 'returned'; notes?: string };
    if (!['pending', 'passed', 'bounced', 'returned'].includes(body.status)) {
      throw badRequest('وضعیت چک معتبر نیست.');
    }

    const [existing] = await db
      .select()
      .from(schema.creditCheques)
      .where(eq(schema.creditCheques.id, numericId))
      .limit(1);
    if (!existing) throw notFound('چک یافت نشد.');

    const actorId = req.currentUser!.id;
    const { updated, paidOrderId } = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(schema.creditCheques)
        .set({
          status: body.status,
          notes: body.notes !== undefined ? body.notes : undefined,
          updatedAt: new Date(),
        })
        .where(eq(schema.creditCheques.id, numericId))
        .returning();
      if (!updated) throw notFound('چک یافت نشد.');
      // A phone cheque plan order: its ledger, credit lock and payment status follow the cheque.
      const plan = updated.status !== existing.status
        ? await applyChequePlanChequeStatus(tx, updated, actorId, body.notes)
        : { paidOrderId: null };
      return { updated, paidOrderId: plan.paidOrderId };
    });
    await logAction(actorId, 'cheque_status', 'credit_cheque', String(updated.id), { from: existing.status, to: updated.status, orderId: updated.orderId });
    if (paidOrderId) void issueFirstPurchaseReward(paidOrderId).catch((err) => req.log.error({ err }, 'failed to issue first purchase reward'));

    if (updated.status !== existing.status) {
      const { sendTelegramNotification } = await import('../../services/telegram.js');
      void sendTelegramNotification('credit.cheque_status_changed', {
        title: '🧾 تغییر وضعیت چک',
        fields: [
          { label: 'شماره چک', value: updated.chequeNumber },
          { label: 'وضعیت قبلی', value: existing.status },
          { label: 'وضعیت جدید', value: updated.status },
          { label: 'مبلغ', value: `${Number(updated.amount).toLocaleString('fa-IR')} تومان` },
        ],
      }).catch((err) => req.log.error({ err }, 'failed to send Telegram cheque status notification'));
      void import('../../services/customer-messaging.js').then(({ sendCustomerNotification }) => sendCustomerNotification(
        updated.userId,
        'credit.cheque_status_changed',
        '🧾 وضعیت چک تغییر کرد',
        `وضعیت چک ${updated.chequeNumber} به «${updated.status}» تغییر کرد. مبلغ: ${Number(updated.amount).toLocaleString('fa-IR')} تومان.`,
      )).catch((err) => req.log.error({ err }, 'failed to send customer Telegram cheque status notification'));
    }

    return reply.send({
      ok: true,
      cheque: {
        id: updated.id,
        userId: updated.userId,
        creditApplicationId: updated.creditApplicationId,
        orderId: updated.orderId,
        chequeNumber: updated.chequeNumber,
        bankName: updated.bankName,
        accountHolder: updated.accountHolder,
        amount: Number(updated.amount),
        dueDate: updated.dueDate,
        status: updated.status,
        imageUrl: updated.imageUrl,
        notes: updated.notes,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  });
};

export default adminCreditRoutes;

