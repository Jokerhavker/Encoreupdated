import axios from "axios";
import QRCode from "qrcode";
import { BotUser, SuperSubscriptionPurchase, UsedTransaction } from "./db.js";

export const SUPER_SUB_MAX_SLOTS = 3;
export const SUPER_SUB_PRICE = 999;
export const SUPER_SUB_DURATION_DAYS = 90; // 3 months
export const FAMPAY_UPI_ID = "send2ayush@fam";
export const SUPER_SUB_UPI_ID = FAMPAY_UPI_ID;
export const SUPER_SUB_PRODUCT_ID = "super_subscription";

export function generateUniquePaymentPurpose(prefix = "ENX"): string {
  const num = Math.floor(10000 + Math.random() * 90000);
  return `${prefix}${num}`;
}

export function buildFamPayUpiString(params: {
  upiId?: string;
  payeeName?: string;
  amount?: number;
  purpose?: string;
}): { upiString: string; purpose: string } {
  const pa = String(params.upiId || FAMPAY_UPI_ID).trim() || FAMPAY_UPI_ID;
  const pn = String(params.payeeName || "Encore XOSINT").trim() || "Encore XOSINT";
  const cleanPurpose = String(params.purpose || "").trim() || generateUniquePaymentPurpose("ENX");
  const amtNum = Number(params.amount);
  const amPart = Number.isFinite(amtNum) && amtNum > 0 ? `&am=${amtNum.toFixed(2)}` : "";
  const encodedPurpose = encodeURIComponent(cleanPurpose);
  const upiString = `upi://pay?pa=${pa}&pn=${encodeURIComponent(pn)}${amPart}&cu=INR&tr=${encodedPurpose}&tn=${encodedPurpose}`;
  return { upiString, purpose: cleanPurpose };
}

export async function buildFamPayQrBuffer(upiString: string): Promise<Buffer> {
  return await QRCode.toBuffer(upiString, {
    type: "png",
    width: 360,
    margin: 2,
    errorCorrectionLevel: "M",
  });
}

export interface SuperSubCacheState {
  soldCount: number;
  maxSlots: number;
  remainingSlots: number;
  isSoldOut: boolean;
}

let cachedSoldCount = 0;
let cacheInitialized = false;
let cacheRefreshInFlight: Promise<SuperSubCacheState> | null = null;

export async function refreshSuperSubCache(): Promise<SuperSubCacheState> {
  if (cacheRefreshInFlight) {
    return cacheRefreshInFlight;
  }

  cacheRefreshInFlight = (async () => {
    try {
      const count = await SuperSubscriptionPurchase.countDocuments();
      cachedSoldCount = Math.min(SUPER_SUB_MAX_SLOTS, Math.max(0, Number(count) || 0));
      cacheInitialized = true;
    } catch (err: any) {
      console.error("[SuperSub Cache Refresh Error]", err?.message || err);
    } finally {
      cacheRefreshInFlight = null;
    }
    return getSuperSubCacheStateSync();
  })();

  return cacheRefreshInFlight;
}

export function getSuperSubCacheStateSync(): SuperSubCacheState {
  const soldCount = Math.min(SUPER_SUB_MAX_SLOTS, Math.max(0, cachedSoldCount));
  const remainingSlots = Math.max(0, SUPER_SUB_MAX_SLOTS - soldCount);
  return {
    soldCount,
    maxSlots: SUPER_SUB_MAX_SLOTS,
    remainingSlots,
    isSoldOut: soldCount >= SUPER_SUB_MAX_SLOTS,
  };
}

export function isSuperSubAvailableSync(): boolean {
  if (!cacheInitialized) {
    // Trigger background load once
    refreshSuperSubCache().catch(() => {});
  }
  return cachedSoldCount < SUPER_SUB_MAX_SLOTS;
}

export async function getSuperSubStatus(): Promise<SuperSubCacheState> {
  return await refreshSuperSubCache();
}

export function isActiveSuperSubscriber(userDoc: any): boolean {
  if (!userDoc) return false;
  const hasFlag = userDoc.isSuperSubscriber === true || userDoc.premiumTier === SUPER_SUB_PRODUCT_ID;
  if (!hasFlag) return false;

  const expiry = userDoc.superSubExpiresAt || userDoc.premiumExpiresAt;
  if (expiry && new Date(expiry).getTime() < Date.now()) {
    return false;
  }
  return true;
}

export function getEffectiveCommandDailyLimit(
  userDoc: any,
  defaultDailyCredits: number | undefined,
  overrideDailyLimit?: number | null
): number {
  const normalDaily = Number(defaultDailyCredits || 0);
  const baseLimit = overrideDailyLimit !== undefined && overrideDailyLimit !== null
    ? Number(overrideDailyLimit)
    : normalDaily;

  if (isActiveSuperSubscriber(userDoc)) {
    return Math.max(baseLimit, normalDaily * 10);
  }
  return baseLimit;
}

export function buildSuperSubUpiQrUrl(purpose?: string): { upiString: string; qrCodeUrl: string; purpose: string } {
  const { upiString, purpose: cleanPurpose } = buildFamPayUpiString({
    upiId: FAMPAY_UPI_ID,
    payeeName: "Encore XOSINT",
    amount: SUPER_SUB_PRICE,
    purpose,
  });
  const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(upiString)}`;
  return { upiString, qrCodeUrl, purpose: cleanPurpose };
}

export async function buildSuperSubUpiQrBuffer(purpose?: string): Promise<{ upiString: string; qrBuffer: Buffer; qrCodeUrl: string; purpose: string }> {
  const base = buildSuperSubUpiQrUrl(purpose);
  const qrBuffer = await buildFamPayQrBuffer(base.upiString);
  return { ...base, qrBuffer };
}

function parseFamPayAmount(val: any): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return NaN;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : NaN;
  }
  return NaN;
}

function extractMatchedFamPayTxn(
  data: any,
  expectedAmount: number,
  fallbackRef: string,
  expectedPurpose?: string
) {
  if (!data) return null;

  const candidates: any[] = [];
  if (Array.isArray(data)) {
    candidates.push(...data);
  } else if (Array.isArray(data.results)) {
    candidates.push(...data.results);
  } else if (data.transaction && typeof data.transaction === "object") {
    candidates.push(data.transaction);
  } else if (data.data && Array.isArray(data.data)) {
    candidates.push(...data.data);
  } else if (data.data && typeof data.data === "object") {
    candidates.push(data.data);
  } else if (
    data.found === true ||
    data.success === true ||
    data.status === "VERIFIED" ||
    data.money !== undefined ||
    data.amount !== undefined ||
    data.utr ||
    data.txn_id ||
    data.id
  ) {
    candidates.push(data);
  }

  for (const item of candidates) {
    if (!item || typeof item !== "object") continue;

    const statusStr = String(item.Payment ?? item.payment ?? item.status ?? "").trim().toLowerCase();
    if (
      statusStr &&
      ["failed", "fail", "pending", "cancelled", "canceled", "rejected", "error"].includes(statusStr)
    ) {
      continue;
    }

    if (expectedPurpose) {
      const itemPurpose = String(item.purpose ?? item.note ?? item.tn ?? "").trim().toLowerCase();
      if (itemPurpose && !itemPurpose.includes(expectedPurpose.toLowerCase())) {
        continue;
      }
    }

    const rawAmt = item.money ?? item.amount ?? item.amt ?? item.txnAmount ?? item.value;
    const txnAmount = parseFamPayAmount(rawAmt);
    if (!isNaN(txnAmount) && txnAmount > 0 && Math.abs(txnAmount - Number(expectedAmount)) < 1.0) {
      const utr = String(
        item.utr ||
          item.utr_number ||
          item.utrNumber ||
          item.refId ||
          item.txn_id ||
          item.transaction_id ||
          item.txnId ||
          item.id ||
          fallbackRef
      ).trim();
      const txnId = String(
        item.txn_id || item.transaction_id || item.txnId || item.id || item.order_id || utr || fallbackRef
      ).trim();
      return {
        utr: utr || fallbackRef,
        txn_id: txnId || fallbackRef,
        amount: txnAmount,
        payer: String(item.payer || item.sender || item.senderName || item.name || item.from || "").trim(),
        purpose: String(item.purpose ?? item.note ?? expectedPurpose ?? "").trim(),
      };
    }
  }

  return null;
}

export interface FamPayVerifyParams {
  expectedAmount: number;
  purpose?: string;
  paymentId?: string;
}

export async function verifyFamPayPayment(params: FamPayVerifyParams) {
  const cleanPurpose = String(params.purpose || "").trim();
  const cleanPaymentId = String(params.paymentId || "").trim();
  const expectedAmount = Number(params.expectedAmount);

  if ((!cleanPurpose && !cleanPaymentId) || !Number.isFinite(expectedAmount) || expectedAmount <= 0) {
    return null;
  }

  // 1. Primary verification via unique purpose/note if provided
  if (cleanPurpose) {
    const purposeUrl = `https://fammapi.vercel.app/fampay?purpose=${encodeURIComponent(cleanPurpose)}`;
    try {
      const res = await axios.get(purposeUrl, { timeout: 15000 });
      const matched = extractMatchedFamPayTxn(res.data, expectedAmount, cleanPurpose, cleanPurpose);
      if (matched) {
        return { ...matched, matchedBy: "purpose" as const };
      }
    } catch (err: any) {
      console.error(`[FamPay Purpose Verification Error] (${purposeUrl}):`, err?.message || err);
    }
  }

  // 2. Fallback verification via UTR or FamPay Transaction ID (?utr= and ?id=)
  if (cleanPaymentId) {
    const endpoints = [
      `https://fammapi.vercel.app/fampay?utr=${encodeURIComponent(cleanPaymentId)}`,
      `https://fammapi.vercel.app/fampay?id=${encodeURIComponent(cleanPaymentId)}`,
    ];

    for (const url of endpoints) {
      try {
        const res = await axios.get(url, { timeout: 15000 });
        const matched = extractMatchedFamPayTxn(res.data, expectedAmount, cleanPaymentId);
        if (matched) {
          return { ...matched, matchedBy: "paymentId" as const };
        }
      } catch (err: any) {
        console.error(`[FamPay Verification Error] (${url}):`, err?.message || err);
      }
    }
  }

  return null;
}

export async function verifyLegacyFamPayPayment(paymentId: string, expectedAmount = SUPER_SUB_PRICE, purpose?: string) {
  return verifyFamPayPayment({
    expectedAmount,
    paymentId,
    purpose,
  });
}

export interface PurchaseSuperSubResult {
  ok: boolean;
  code?: "INVALID_INPUT" | "SOLD_OUT" | "ALREADY_OWNED" | "ALREADY_USED" | "PURPOSE_NOT_FOUND" | "NOT_FOUND" | "USER_NOT_FOUND" | "ERROR";
  error?: string;
  slotNumber?: number;
  soldCount?: number;
  remainingSlots?: number;
  isSoldOut?: boolean;
  expiresAt?: Date;
  utr?: string;
  txnId?: string;
  payer?: string;
}

export async function purchaseSuperSubscription(params: {
  telegramId: string;
  username?: string;
  firstName?: string;
  paymentId?: string;
  purpose?: string;
  source?: "bot" | "webapp";
}): Promise<PurchaseSuperSubResult> {
  const telegramId = String(params.telegramId || "").trim();
  const cleanPaymentId = String(params.paymentId || "").trim();
  const cleanPurpose = String(params.purpose || "").trim();
  const source = params.source || "bot";

  if (!telegramId || (!cleanPaymentId && !cleanPurpose)) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Telegram ID and payment Reference Note or UTR / FamPay Transaction ID are required.",
    };
  }

  try {
    // 1. Check capacity before hitting payment gateway
    const currentStatus = await refreshSuperSubCache();
    if (currentStatus.isSoldOut) {
      return {
        ok: false,
        code: "SOLD_OUT",
        error: "Sold Out! All 3/3 Limited-Time Super Subscription slots have already been claimed.",
        soldCount: currentStatus.soldCount,
        remainingSlots: 0,
        isSoldOut: true,
      };
    }

    // 2. Check if this user already holds a Super Subscription slot
    const existingBuyer = await SuperSubscriptionPurchase.findOne({ telegramId });
    if (existingBuyer) {
      return {
        ok: false,
        code: "ALREADY_OWNED",
        error: "You have already claimed a Limited-Time Super Subscription slot.",
      };
    }

    // 3. Double-spend check on raw input IDs
    const lookupIds = [cleanPaymentId, cleanPurpose].filter(Boolean);
    if (lookupIds.length > 0) {
      const spentTxn = await UsedTransaction.findOne({ transactionId: { $in: lookupIds } });
      if (spentTxn) {
        return {
          ok: false,
          code: "ALREADY_USED",
          error: "This transaction / reference ID has already been verified and used.",
        };
      }
    }

    // 4. Ensure user record exists
    let userDoc = await BotUser.findOne({ telegramId });
    if (!userDoc) {
      userDoc = await BotUser.create({
        telegramId,
        username: params.username,
        firstName: params.firstName || "User",
        hasStartedBot: true,
      });
    }

    // 5. Verify via FamPay API (?purpose= first, then ?utr= / ?id= fallback)
    const foundTxn = await verifyFamPayPayment({
      expectedAmount: SUPER_SUB_PRICE,
      purpose: cleanPurpose,
      paymentId: cleanPaymentId,
    });
    if (!foundTxn) {
      if (cleanPaymentId) {
        try {
          userDoc.purchaseHistory.push({
            productId: SUPER_SUB_PRODUCT_ID,
            productName: "Super Subscription (3 Months — 10x Credits)",
            price: SUPER_SUB_PRICE,
            transactionId: cleanPaymentId,
            utr: cleanPaymentId,
            date: new Date(),
            status: "Failed",
          });
          await userDoc.save();
        } catch (logErr) {
          console.error("[SuperSub Failed Log Error]", logErr);
        }

        return {
          ok: false,
          code: "NOT_FOUND",
          error: `Transaction not found on FamPay Gateway or amount does not match ₹${SUPER_SUB_PRICE}. Make sure you paid ₹${SUPER_SUB_PRICE} to ${FAMPAY_UPI_ID} and entered a valid UTR or FamPay Transaction ID.`,
        };
      }

      return {
        ok: false,
        code: "PURPOSE_NOT_FOUND",
        error: `No payment found yet for Reference ID ${cleanPurpose}. Wait a few seconds and retry, or enter your 12-digit UTR / FamPay Transaction ID below.`,
      };
    }

    const fallbackRef = cleanPaymentId || cleanPurpose;
    const finalUtr = foundTxn.utr || fallbackRef;
    const finalTxnId = foundTxn.txn_id || fallbackRef;

    // 6. Double-spend check on resolved identifiers
    const resolvedIds = Array.from(new Set([finalUtr, finalTxnId, cleanPurpose].filter(Boolean)));
    const doubleUsed = await UsedTransaction.findOne({ transactionId: { $in: resolvedIds } });
    if (doubleUsed) {
      return {
        ok: false,
        code: "ALREADY_USED",
        error: "This FamPay transaction has already been redeemed for another purchase.",
      };
    }

    // 7. Atomically claim one of slots 1..3
    const durationMs = SUPER_SUB_DURATION_DAYS * 24 * 60 * 60 * 1000;
    const baseExpiry = userDoc.premiumExpiresAt && new Date(userDoc.premiumExpiresAt).getTime() > Date.now()
      ? new Date(userDoc.premiumExpiresAt).getTime()
      : Date.now();
    const expiresAt = new Date(baseExpiry + durationMs);

    let claimedDoc: any = null;
    for (let slot = 1; slot <= SUPER_SUB_MAX_SLOTS; slot++) {
      const taken = await SuperSubscriptionPurchase.findOne({ slotNumber: slot });
      if (taken) continue;

      try {
        claimedDoc = await SuperSubscriptionPurchase.create({
          slotNumber: slot,
          telegramId,
          username: userDoc.username || params.username,
          firstName: userDoc.firstName || params.firstName,
          amount: SUPER_SUB_PRICE,
          paymentId: fallbackRef,
          utr: finalUtr,
          txnId: finalTxnId,
          payer: foundTxn.payer || "",
          purchasedAt: new Date(),
          expiresAt,
          source,
        });
        break;
      } catch (createErr: any) {
        if (createErr?.code === 11000) {
          // Concurrent claim on same slotNumber or telegramId; check if telegramId duplicate
          const dupUser = await SuperSubscriptionPurchase.findOne({ telegramId });
          if (dupUser) {
            return {
              ok: false,
              code: "ALREADY_OWNED",
              error: "You have already claimed a Super Subscription slot.",
            };
          }
          continue; // Try next slot
        }
        throw createErr;
      }
    }

    if (!claimedDoc) {
      await refreshSuperSubCache();
      return {
        ok: false,
        code: "SOLD_OUT",
        error: "Sold Out! All 3/3 Super Subscription slots were claimed before your verification completed.",
        soldCount: SUPER_SUB_MAX_SLOTS,
        remainingSlots: 0,
        isSoldOut: true,
      };
    }

    // 8. Mark UsedTransaction (roll back slot if UsedTransaction throws duplicate concurrently)
    try {
      for (const txKey of resolvedIds) {
        await UsedTransaction.create({
          transactionId: txKey,
          telegramId,
          amount: SUPER_SUB_PRICE,
          type: SUPER_SUB_PRODUCT_ID,
        });
      }
    } catch (txnErr: any) {
      await SuperSubscriptionPurchase.deleteOne({ _id: claimedDoc._id }).catch(() => {});
      await refreshSuperSubCache();
      if (txnErr?.code === 11000) {
        return {
          ok: false,
          code: "ALREADY_USED",
          error: "This FamPay transaction was already applied simultaneously.",
        };
      }
      throw txnErr;
    }

    // 9. Upgrade BotUser with all features unlocked + Super Subscriber status
    userDoc.isPremium = true;
    userDoc.isSuperSubscriber = true;
    userDoc.premiumTier = SUPER_SUB_PRODUCT_ID;
    userDoc.premiumExpiresAt = expiresAt;
    userDoc.superSubExpiresAt = expiresAt;
    userDoc.purchaseHistory.push({
      productId: SUPER_SUB_PRODUCT_ID,
      productName: `Super Subscription (Slot #${claimedDoc.slotNumber}/3 — 3 Months, 10x Credits)`,
      price: SUPER_SUB_PRICE,
      transactionId: finalTxnId,
      utr: finalUtr,
      date: new Date(),
      status: "Success",
    });
    await userDoc.save();

    const updatedState = await refreshSuperSubCache();

    return {
      ok: true,
      slotNumber: claimedDoc.slotNumber,
      soldCount: updatedState.soldCount,
      remainingSlots: updatedState.remainingSlots,
      isSoldOut: updatedState.isSoldOut,
      expiresAt,
      utr: finalUtr,
      txnId: finalTxnId,
      payer: foundTxn.payer || "",
    };
  } catch (err: any) {
    console.error("[purchaseSuperSubscription Error]", err);
    return {
      ok: false,
      code: "ERROR",
      error: err?.message || "Unexpected error while verifying Super Subscription payment.",
    };
  }
}

export async function purchaseSuperSubscriptionWithBalance(params: {
  telegramId: string;
  username?: string;
  firstName?: string;
  source?: "bot" | "webapp";
}): Promise<PurchaseSuperSubResult & { inrBalance?: number }> {
  const telegramId = String(params.telegramId || "").trim();
  const source = params.source || "webapp";

  if (!telegramId) {
    return { ok: false, code: "INVALID_INPUT", error: "Telegram ID is required." };
  }

  let balanceDeducted = false;
  try {
    const currentStatus = await refreshSuperSubCache();
    if (currentStatus.isSoldOut) {
      return {
        ok: false,
        code: "SOLD_OUT",
        error: "Sold Out! All 3/3 Limited-Time Super Subscription slots have already been claimed.",
        soldCount: currentStatus.soldCount,
        remainingSlots: 0,
        isSoldOut: true,
      };
    }

    const existingBuyer = await SuperSubscriptionPurchase.findOne({ telegramId });
    if (existingBuyer) {
      return {
        ok: false,
        code: "ALREADY_OWNED",
        error: "You have already claimed a Limited-Time Super Subscription slot.",
      };
    }

    // Atomically verify & deduct INR Balance
    const debitedUser = await BotUser.findOneAndUpdate(
      { telegramId, inrBalance: { $gte: SUPER_SUB_PRICE } },
      { $inc: { inrBalance: -SUPER_SUB_PRICE } },
      { new: true }
    );

    if (!debitedUser) {
      const existingUser = await BotUser.findOne({ telegramId });
      const available = existingUser ? Number(existingUser.inrBalance || 0) : 0;
      return {
        ok: false,
        code: "INVALID_INPUT",
        error: `Insufficient INR Balance. Required ₹${SUPER_SUB_PRICE}, your balance is ₹${available.toFixed(2)}. Top up your wallet first or pay via FamPay UPI.`,
      };
    }
    balanceDeducted = true;

    const durationMs = SUPER_SUB_DURATION_DAYS * 24 * 60 * 60 * 1000;
    const baseExpiry = debitedUser.premiumExpiresAt && new Date(debitedUser.premiumExpiresAt).getTime() > Date.now()
      ? new Date(debitedUser.premiumExpiresAt).getTime()
      : Date.now();
    const expiresAt = new Date(baseExpiry + durationMs);
    const balRef = `BAL-SUPERSUB-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    let claimedDoc: any = null;
    for (let slot = 1; slot <= SUPER_SUB_MAX_SLOTS; slot++) {
      const taken = await SuperSubscriptionPurchase.findOne({ slotNumber: slot });
      if (taken) continue;

      try {
        claimedDoc = await SuperSubscriptionPurchase.create({
          slotNumber: slot,
          telegramId,
          username: debitedUser.username || params.username,
          firstName: debitedUser.firstName || params.firstName,
          amount: SUPER_SUB_PRICE,
          paymentId: balRef,
          utr: "WALLET_BALANCE",
          txnId: balRef,
          payer: "INR Wallet Balance",
          purchasedAt: new Date(),
          expiresAt,
          source,
        });
        break;
      } catch (createErr: any) {
        if (createErr?.code === 11000) {
          const dupUser = await SuperSubscriptionPurchase.findOne({ telegramId });
          if (dupUser) {
            await BotUser.findOneAndUpdate({ telegramId }, { $inc: { inrBalance: SUPER_SUB_PRICE } });
            balanceDeducted = false;
            return {
              ok: false,
              code: "ALREADY_OWNED",
              error: "You have already claimed a Super Subscription slot.",
            };
          }
          continue;
        }
        throw createErr;
      }
    }

    if (!claimedDoc) {
      await BotUser.findOneAndUpdate({ telegramId }, { $inc: { inrBalance: SUPER_SUB_PRICE } });
      balanceDeducted = false;
      await refreshSuperSubCache();
      return {
        ok: false,
        code: "SOLD_OUT",
        error: "Sold Out! All 3/3 Super Subscription slots were claimed before your checkout completed. Your ₹999 balance was not charged.",
        soldCount: SUPER_SUB_MAX_SLOTS,
        remainingSlots: 0,
        isSoldOut: true,
      };
    }

    const updatedUser = await BotUser.findOneAndUpdate(
      { telegramId },
      {
        $set: {
          isPremium: true,
          isSuperSubscriber: true,
          premiumTier: SUPER_SUB_PRODUCT_ID,
          premiumExpiresAt: expiresAt,
          superSubExpiresAt: expiresAt,
        },
        $push: {
          purchaseHistory: {
            productId: SUPER_SUB_PRODUCT_ID,
            productName: `Super Subscription (Slot #${claimedDoc.slotNumber}/3 — 3 Months, 10x Credits)`,
            price: SUPER_SUB_PRICE,
            transactionId: balRef,
            utr: "WALLET_BALANCE",
            date: new Date(),
            status: "Success",
          },
          walletHistory: {
            type: "purchase",
            amount: SUPER_SUB_PRICE,
            balanceAfter: Math.round(Number(debitedUser.inrBalance || 0) * 100) / 100,
            description: `Super Subscription (Slot #${claimedDoc.slotNumber}/3 — 3 Months)`,
            referenceId: balRef,
            status: "Success",
            date: new Date(),
          },
        },
      },
      { new: true }
    );

    const updatedState = await refreshSuperSubCache();

    return {
      ok: true,
      slotNumber: claimedDoc.slotNumber,
      soldCount: updatedState.soldCount,
      remainingSlots: updatedState.remainingSlots,
      isSoldOut: updatedState.isSoldOut,
      expiresAt,
      utr: "WALLET_BALANCE",
      txnId: balRef,
      payer: "INR Wallet Balance",
      inrBalance: Math.round(Number(updatedUser?.inrBalance ?? debitedUser.inrBalance ?? 0) * 100) / 100,
    };
  } catch (err: any) {
    if (balanceDeducted) {
      await BotUser.findOneAndUpdate({ telegramId }, { $inc: { inrBalance: SUPER_SUB_PRICE } }).catch(() => {});
    }
    console.error("[purchaseSuperSubscriptionWithBalance Error]", err);
    return {
      ok: false,
      code: "ERROR",
      error: err?.message || "Unexpected error while purchasing Super Subscription from balance.",
    };
  }
}

export function buildSuperSubButtonForContext(isGroup: boolean, botUsername?: string) {
  if (!isSuperSubAvailableSync()) return null;
  if (isGroup && botUsername) {
    return {
      text: "CHECKOUT SUPER SUBSCRIPTION",
      url: `https://t.me/${botUsername}?start=supersub`,
    };
  }
  return {
    text: "CHECKOUT SUPER SUBSCRIPTION",
    callback_data: "checkout_super_sub",
  };
}

export function appendSuperSubButtonToExtra(extra: any, isGroup: boolean, botUsername?: string): any {
  const cleanExtra = extra && typeof extra === "object" ? { ...extra } : {};
  const skip = Boolean(cleanExtra._skipSuperSubButton);
  if ("_skipSuperSubButton" in cleanExtra) {
    delete cleanExtra._skipSuperSubButton;
  }

  if (skip || !isSuperSubAvailableSync()) {
    return Object.keys(cleanExtra).length > 0 ? cleanExtra : extra;
  }

  const btn = buildSuperSubButtonForContext(isGroup, botUsername);
  if (!btn) {
    return cleanExtra;
  }

  const existingMarkup = cleanExtra.reply_markup;
  if (existingMarkup && (existingMarkup.keyboard || existingMarkup.remove_keyboard || existingMarkup.force_reply)) {
    // Cannot mix reply keyboard / remove_keyboard with inline_keyboard
    return cleanExtra;
  }

  const existingRows = Array.isArray(existingMarkup?.inline_keyboard)
    ? existingMarkup.inline_keyboard.map((row: any) => (Array.isArray(row) ? [...row] : row))
    : [];

  // Prevent duplicate Super Sub CTA button if already included
  const alreadyHasSuperSub = existingRows.some((row: any) =>
    Array.isArray(row) &&
    row.some(
      (b: any) =>
        b?.callback_data === "checkout_super_sub" ||
        (typeof b?.url === "string" && b.url.includes("start=supersub")) ||
        b?.text === "CHECKOUT SUPER SUBSCRIPTION"
    )
  );

  if (!alreadyHasSuperSub) {
    existingRows.push([btn]);
  }

  cleanExtra.reply_markup = {
    ...(existingMarkup || {}),
    inline_keyboard: existingRows,
  };

  return cleanExtra;
}
