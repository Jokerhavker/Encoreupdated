import { Telegraf, Markup } from "telegraf";
import axios from "axios";
import {
  Command,
  BotUser,
  BotGroup,
  Setting,
  Statlog,
  PendingAction,
  getCachedAppUrl,
} from "./db.js";
import {
  SUPER_SUB_MAX_SLOTS,
  SUPER_SUB_PRICE,
  SUPER_SUB_UPI_ID,
  SUPER_SUB_PRODUCT_ID,
  getSuperSubStatus,
  refreshSuperSubCache,
  isActiveSuperSubscriber,
  getEffectiveCommandDailyLimit,
  buildSuperSubUpiQrBuffer,
  generateUniquePaymentPurpose,
  purchaseSuperSubscription,
  appendSuperSubButtonToExtra,
} from "./superSubService.js";

// Helper to resolve active preview/prod domain dynamically
export function getAppUrl(): string {
  const cached = getCachedAppUrl();
  if (cached) return cached;
  const vercelUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (vercelUrl) return `https://${vercelUrl}`;
  return process.env.VITE_APP_URL || process.env.APP_URL || "https://ais-dev-7zposvri3knpwk5wp3qxma-68179712237.asia-southeast1.run.app";
}

// Global map to track user checkout state (Super Subscription FamPay flow)
const botShopStates = new Map<string, {
  state: 'awaiting_utr';
  type: 'super_sub';
  productId: string;
  amount: number;
  purpose?: string;
}>();

// Super Admin Telegram IDs
export const BOT_ADMIN_IDS = ["8033206631", "8241699347"];

export function isBotSuperAdmin(userId: string | number | undefined): boolean {
  if (!userId) return false;
  return BOT_ADMIN_IDS.includes(String(userId));
}

// Session map for in-bot admin wizard
interface BotAdminSession {
  action:
    | 'search_user'
    | 'add_credits_direct'
    | 'sub_credits_direct'
    | 'add_credits_custom'
    | 'sub_credits_custom'
    | 'set_credits_custom'
    | 'set_coins_prompt'
    | 'set_coins_custom'
    | 'vip_prompt'
    | 'vip_custom'
    | 'ban_prompt'
    | 'ban_custom'
    | 'broadcast_prompt'
    | 'broadcast_confirm'
    | 'add_credits_amount'
    | 'sub_credits_amount'
    | 'set_credits_amount'
    | 'set_coins_amount';
  targetUserId?: string;
  targetCommand?: string;
  broadcastText?: string;
}
const botAdminSessions = new Map<string, BotAdminSession>();

async function resolveTargetUser(input: string): Promise<any> {
  const clean = String(input || '').trim();
  if (!clean) return null;

  // 1. Try numeric telegramId
  let user = await BotUser.findOne({ telegramId: clean });
  if (user) return user;

  // 2. Try @username or username
  const norm = clean.replace(/^@/, '');
  user = await BotUser.findOne({ username: new RegExp(`^${norm}$`, 'i') });
  if (user) return user;

  // 3. Try name matching
  user = await BotUser.findOne({
    $or: [
      { username: new RegExp(norm, 'i') },
      { firstName: new RegExp(norm, 'i') },
      { lastName: new RegExp(norm, 'i') }
    ]
  });
  return user;
}

function getUserCommonCredits(userDoc: any, cmd: string): number {
  if (!userDoc || !userDoc.commonCredits) return 0;
  const cleanCmd = cmd.startsWith('/') ? cmd : '/' + cmd;
  if (typeof userDoc.commonCredits.get === 'function') {
    return userDoc.commonCredits.get(cleanCmd) || 0;
  }
  return userDoc.commonCredits[cleanCmd] || 0;
}

function setUserCommonCredits(userDoc: any, cmd: string, amount: number) {
  if (!userDoc.commonCredits) {
    userDoc.commonCredits = new Map();
  }
  const cleanCmd = cmd.startsWith('/') ? cmd : '/' + cmd;
  if (typeof userDoc.commonCredits.set === 'function') {
    userDoc.commonCredits.set(cleanCmd, amount);
  } else {
    userDoc.commonCredits[cleanCmd] = amount;
  }
  userDoc.markModified('commonCredits');
}

function addOrRemoveUserCredits(userDoc: any, cmd: string, delta: number): number {
  const current = getUserCommonCredits(userDoc, cmd);
  const newBalance = Math.max(0, current + delta);
  setUserCommonCredits(userDoc, cmd, newBalance);
  return newBalance;
}

function setUserDailyLimit(userDoc: any, cmd: string, limit: number, isUnlimited = false) {
  const cleanCmd = cmd.startsWith('/') ? cmd : '/' + cmd;
  let list = userDoc.commandCredits || [];
  const idx = list.findIndex((c: any) => c.command === cleanCmd);
  if (idx >= 0) {
    list[idx].dailyLimit = limit;
    list[idx].isUnlimited = isUnlimited;
  } else {
    list.push({ command: cleanCmd, dailyLimit: limit, isUnlimited });
  }
  userDoc.commandCredits = list;
  userDoc.markModified('commandCredits');
}

async function renderAdminUserProfile(user: any): Promise<{ text: string; markup: any }> {
  const creditCmds = await Command.find({ isCreditBased: true });
  let creditsText = "";

  if (creditCmds.length > 0) {
    creditCmds.forEach((cmd: any) => {
      const override = user.commandCredits?.find((c: any) => c.command === cmd.command);
      const limit = override?.isUnlimited ? "Unlimited" : (override?.dailyLimit ?? cmd.defaultDailyCredits ?? 0);
      const commonBal = getUserCommonCredits(user, cmd.command);
      creditsText += `• \`${cmd.command}\`: Daily \`${limit}\` | Extra: *${commonBal}*\n`;
    });
  } else {
    creditsText = "• No credit-based commands configured in system\n";
  }

  const expiryStr = user.isPremium
    ? (user.premiumExpiresAt ? new Date(user.premiumExpiresAt).toLocaleDateString("en-IN") : "Lifetime")
    : "None";

  const userText = `👤 *USER DETAILS INSPECTION*\n\n` +
    `🆔 *Telegram ID:* \`${user.telegramId}\`\n` +
    `👤 *Name:* ${user.firstName || 'N/A'} ${user.username ? `(@${user.username})` : ''}\n` +
    `📊 *Status:* ${user.isBanned ? "🚫 BANNED" : "✅ ACTIVE"}\n` +
    `👑 *Role:* ${user.isAdmin ? "🛡️ Admin" : user.isPremium ? "⭐ VIP Member" : "Standard User"}\n` +
    `⏳ *VIP Expiry:* \`${expiryStr}\`\n` +
    `💳 *INR Wallet Balance:* *₹${Number(user.inrBalance || 0).toFixed(2)}*\n` +
    `🪙 *ENC Coins Balance:* *${user.encCoins || 0}*\n` +
    `📈 *Total Interactions:* ${user.interactions || 0}\n` +
    `💬 *Started Bot in PM:* ${user.hasStartedBot ? "Yes" : "No"}\n` +
    `👥 *Group Daily Limit:* ${user.isGroupUnlimited ? "Unlimited" : (user.groupCreditsLimit ?? 50)} (Used: ${user.groupCreditsUsed || 0})\n\n` +
    `⚡ *Command Credits Breakdown:*\n${creditsText}`;

  const markup = {
    inline_keyboard: [
      [
        { text: "⚡ Add Credits", callback_data: `adm_add_c:${user.telegramId}` },
        { text: "➖ Remove Credits", callback_data: `adm_sub_c:${user.telegramId}` }
      ],
      [
        { text: "✏️ Set Daily Limit", callback_data: `adm_lim_c:${user.telegramId}` },
        { text: "🪙 Edit ENC Coins", callback_data: `adm_coin_menu:${user.telegramId}` }
      ],
      [
        { text: "👑 VIP Management", callback_data: `adm_vip_menu:${user.telegramId}` },
        { text: user.isBanned ? "🟢 Unban User" : "🚫 Ban User", callback_data: `adm_ban:${user.telegramId}` }
      ],
      [
        { text: "🔄 Reset Today's Usage", callback_data: `adm_reset_usage:${user.telegramId}` },
        { text: "🔍 Search Another User", callback_data: "adm_search_user" }
      ],
      [
        { text: "🔙 Admin Menu", callback_data: "admin_main_menu" }
      ]
    ]
  };

  return { text: userText, markup };
}

async function showAdminMainMenu(ctx: any) {
  const userId = String(ctx.from?.id);
  if (!isBotSuperAdmin(userId)) {
    const replyOpts = ctx.callbackQuery ? {} : { reply_parameters: { message_id: ctx.message?.message_id } };
    return ctx.reply("⛔ *Access Denied:* This admin panel is reserved for authorized bot administrators (Ayush & Arush).", { parse_mode: "Markdown", ...replyOpts });
  }

  botAdminSessions.delete(userId);

  const [totalUsers, totalGroups, totalCommands, bannedCount, premiumCount] = await Promise.all([
    BotUser.countDocuments(),
    BotGroup.countDocuments(),
    Command.countDocuments(),
    BotUser.countDocuments({ isBanned: true }),
    BotUser.countDocuments({ isPremium: true })
  ]);

  const activeToday = await BotUser.countDocuments({
    "commandUsage.lastResetDate": new Date().toISOString().split("T")[0]
  });

  const appUrl = getAppUrl();
  const adminName = userId === "8033206631" ? "Ayush" : userId === "8241699347" ? "Arush" : (ctx.from?.first_name || "Admin");

  const messageText = `👑 *ENCORE XOSINT — SUPER ADMIN PANEL* 👑\n\n` +
    `👋 Logged in as: *${adminName}* (\`${userId}\`)\n\n` +
    `📊 *Live Database Statistics:*\n` +
    `• 👥 Total Users: *${totalUsers.toLocaleString()}*\n` +
    `• ⚡ Active Users Today: *${activeToday.toLocaleString()}*\n` +
    `• 🏰 Tracked Groups: *${totalGroups.toLocaleString()}*\n` +
    `• ⚡ Available Commands: *${totalCommands.toLocaleString()}*\n` +
    `• 👑 VIP / Premium Users: *${premiumCount.toLocaleString()}*\n` +
    `• 🚫 Banned Users: *${bannedCount.toLocaleString()}*\n\n` +
    `⚡ *Quick Text Commands:*\n` +
    `• Search: \`/user <id or username>\`\n` +
    `• Add Credits: \`/addcredits <id> <command> <amount>\`\n` +
    `• Remove Credits: \`/removecredits <id> <command> <amount>\`\n` +
    `• Set Daily Limit: \`/setcredits <id> <command> <limit>\`\n` +
    `• Set Coins: \`/setcoins <id> <amount>\` | \`/addcoins <id> <amount>\`\n` +
    `• VIP: \`/setvip <id> [days]\` | \`/removevip <id>\`\n` +
    `• Moderation: \`/ban <id>\` | \`/unban <id>\`\n\n` +
    `Choose an administration option below:`;

  const keyboard = {
    inline_keyboard: [
      [{ text: "🔍 Search & Inspect User Details", callback_data: "adm_search_user" }],
      [
        { text: "⚡ Add Credits to User", callback_data: "adm_add_credits_direct" },
        { text: "➖ Remove Credits from User", callback_data: "adm_sub_credits_direct" }
      ],
      [
        { text: "🪙 Edit ENC Coins", callback_data: "adm_coins_prompt" },
        { text: "👑 VIP Management", callback_data: "adm_vip_prompt" }
      ],
      [
        { text: "🚫 Ban / Unban User", callback_data: "adm_ban_prompt" },
        { text: "📢 Broadcast Message", callback_data: "adm_broadcast_prompt" }
      ],
      [
        { text: "📊 Detailed System Analytics", callback_data: "adm_system_stats" },
        { text: "🌐 Open Web Admin Portal", web_app: { url: `${appUrl}/users` } }
      ],
      [{ text: "🔙 Return to Start Menu", callback_data: "view_start" }]
    ]
  };

  if (ctx.callbackQuery && ctx.callbackQuery.message) {
    await ctx.editMessageText(messageText, { parse_mode: "Markdown", reply_markup: keyboard }).catch(() => {});
  } else {
    await ctx.reply(messageText, { parse_mode: "Markdown", reply_markup: keyboard }).catch(() => {});
  }
}

// Render Shop WebApp launcher (Main Bot uses WebApp instead of inbuilt button shop)
async function showBotShopMenu(ctx: any) {
  const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  const botUsername = ctx.botInfo?.username || "bot";
  const userId = String(ctx.from?.id || "");
  const appUrl = getAppUrl();

  if (isGroup) {
    await ctx.reply(
      `🛍️ *ENCORE XOSINT Storefront*\n\nOpen our Shop WebApp in private chat to browse subscriptions, buy command credits, or top up your INR Balance.`,
      {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [
            [{ text: "🛒 Open Shop in PM", url: `https://t.me/${botUsername}?start=shop` }]
          ]
        }
      }
    ).catch(() => {});
    return;
  }

  let inrBalance = 0;
  try {
    if (userId) {
      const userDoc = await BotUser.findOne({ telegramId: userId }).select("inrBalance").lean();
      inrBalance = Number((userDoc as any)?.inrBalance || 0);
    }
  } catch {}

  const shopUrl = `${appUrl}/shop?userid=${userId}`;
  const walletUrl = `${appUrl}/shop?userid=${userId}&tab=wallet`;

  const messageText = `🛍️ *ENCORE XOSINT Storefront* 🛍️\n\n` +
    `💳 *Your Wallet Balance:* *₹${inrBalance.toFixed(2)}*\n\n` +
    `Open the Shop WebApp below to:\n` +
    `• Browse Subscription Tiers & Command Credit Packs\n` +
    `• Add INR to your Balance or pay directly at checkout\n` +
    `• Track purchases & wallet transactions`;

  const keyboard = {
    inline_keyboard: [
      [{ text: "🛒 Open Shop WebApp", web_app: { url: shopUrl }, style: "success" } as any],
      [{ text: "💰 Top Up INR Balance", web_app: { url: walletUrl } } as any],
      [{ text: "🔙 Back to Start", callback_data: "view_start" }]
    ]
  };

  if (ctx.callbackQuery && ctx.callbackQuery.message) {
    await ctx.editMessageText(messageText, { parse_mode: "Markdown", reply_markup: keyboard }).catch(() => {});
  } else {
    await ctx.reply(messageText, { parse_mode: "Markdown", reply_markup: keyboard }).catch(() => {});
  }
}

// Render Wallet / INR Balance screen
async function showBalanceMenu(ctx: any) {
  const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  const botUsername = ctx.botInfo?.username || "bot";
  const userId = String(ctx.from?.id || "");
  const appUrl = getAppUrl();

  if (isGroup) {
    await ctx.reply(
      `💰 *INR Wallet Balance*\n\nPlease open private chat to view your wallet balance, top up INR, or donate using your balance.`,
      {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [
            [{ text: "💰 Open Wallet in PM", url: `https://t.me/${botUsername}?start=balance` }]
          ]
        }
      }
    ).catch(() => {});
    return;
  }

  if (!userId) return;

  let userDoc = await BotUser.findOne({ telegramId: userId });
  if (!userDoc) {
    userDoc = await BotUser.create({
      telegramId: userId,
      firstName: ctx.from?.first_name || "User",
      username: ctx.from?.username,
      inrBalance: 0,
    });
  }

  const balance = Number(userDoc.inrBalance || 0);
  const walletHistory = Array.isArray(userDoc.walletHistory) ? [...userDoc.walletHistory] : [];
  const recentTxns = walletHistory
    .sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 4);

  let ledgerText = "";
  if (recentTxns.length > 0) {
    ledgerText = `\n🧾 *Recent Wallet Activity:*\n`;
    recentTxns.forEach((tx: any) => {
      const sign = tx.type === "deposit" || tx.type === "refund" ? "+" : "-";
      const dateStr = tx.date ? new Date(tx.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "";
      ledgerText += `• ${sign}₹${Number(tx.amount || 0).toFixed(2)} — ${tx.description || tx.type} (${dateStr})\n`;
    });
  }

  const walletUrl = `${appUrl}/shop?userid=${userId}&tab=wallet`;
  const shopUrl = `${appUrl}/shop?userid=${userId}`;
  const donateUrl = `${appUrl}/donate?userid=${userId}`;

  const messageText = `💰 *Your INR Wallet Balance* 💰\n\n` +
    `💳 *Available Balance:* *₹${balance.toFixed(2)}*\n` +
    `🪙 *ENC Coins:* ${userDoc.encCoins || 0}\n\n` +
    `Use your INR Balance to buy Shop subscriptions & command credits instantly (no UTR wait at checkout) or support our community via donations.` +
    `${ledgerText}`;

  const keyboard = {
    inline_keyboard: [
      [{ text: "➕ Add INR Balance (Top Up)", web_app: { url: walletUrl }, style: "success" } as any],
      [
        { text: "🛒 Open Shop", web_app: { url: shopUrl } } as any,
        { text: "❤️ Donate via Balance", web_app: { url: donateUrl } } as any,
      ],
      [
        { text: "👤 My Profile", callback_data: "view_profile" },
        { text: "🔙 Back to Start", callback_data: "view_start" },
      ]
    ]
  };

  if (ctx.callbackQuery && ctx.callbackQuery.message) {
    await ctx.editMessageText(messageText, { parse_mode: "Markdown", reply_markup: keyboard }).catch(() => {});
  } else {
    await ctx.reply(messageText, { parse_mode: "Markdown", reply_markup: keyboard }).catch(() => {});
  }
}

function escapeBotMarkdown(text: string): string {
  return String(text || "").replace(/([_*`\[])/g, "\\$1");
}

// Render clean, compact Start Menu with Name, Balance & VIP Status
async function showStartMenu(ctx: any, extraReplyOpts: any = {}) {
  const appUrl = getAppUrl();
  const userId = String(ctx.from?.id || "");
  const shopUrl = `${appUrl}/shop?userid=${userId}`;

  let userDoc: any = null;
  try {
    if (userId) {
      userDoc = await BotUser.findOne({ telegramId: userId }).lean();
    }
  } catch {}

  const rawName =
    [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(" ").trim() ||
    userDoc?.firstName ||
    "User";
  const safeName = escapeBotMarkdown(rawName);
  const inrBalance = Number(userDoc?.inrBalance || 0);

  const superSubActive = isActiveSuperSubscriber(userDoc);
  const isVipActive =
    Boolean(userDoc?.isPremium) &&
    (!userDoc?.premiumExpiresAt || new Date(userDoc.premiumExpiresAt).getTime() > Date.now());

  let vipStatusText = "Standard";
  if (superSubActive) {
    vipStatusText = "🔥 Super Subscriber (10x)";
  } else if (isVipActive) {
    let tierLabel = "VIP Active";
    if (userDoc?.premiumTier) {
      try {
        const tiersSetting = await Setting.findOne({ key: "subscriptionTiers" }).lean();
        const tiers = Array.isArray((tiersSetting as any)?.value) ? (tiersSetting as any).value : [];
        const matched = tiers.find((t: any) => t.id === userDoc.premiumTier);
        if (matched?.name) tierLabel = String(matched.name);
      } catch {}
    }
    vipStatusText = `👑 ${escapeBotMarkdown(tierLabel)}`;
  }

  const startText =
    `✨ *ENCORE XOSINT*\n\n` +
    `👤 *Name:* ${safeName}\n` +
    `💳 *Balance:* ₹${inrBalance.toFixed(2)}\n` +
    `👑 *VIP Status:* ${vipStatusText}\n\n` +
    `_Choose an option below or run any command._`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: "👤 My Profile", callback_data: "view_profile", style: "success" } as any,
        { text: "💰 Balance", callback_data: "view_balance", style: "primary" } as any,
      ],
      [{ text: "🛒 Open Shop WebApp", web_app: { url: shopUrl }, style: "success" } as any],
      [{ text: "⚙️ More Options", callback_data: "view_more_options", style: "primary" } as any],
    ],
  };

  const payload = {
    ...extraReplyOpts,
    parse_mode: "Markdown",
    _skipSuperSubButton: true,
    reply_markup: keyboard,
  };

  if (ctx.callbackQuery && ctx.callbackQuery.message) {
    await ctx.editMessageText(startText, payload).catch(() => {});
  } else {
    await ctx.reply(startText, payload).catch(() => {});
  }
}

// Render More Options menu containing secondary tools, admin panel (admins only), and super subscription
async function showMoreOptionsMenu(ctx: any) {
  const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  if (isGroup) return;

  const appUrl = getAppUrl();
  const userId = String(ctx.from?.id || "");
  const mirrorsUrl = `${appUrl}/mirrors?userid=${userId}`;
  const massRunUrl = `${appUrl}/mass-run?userid=${userId}`;
  const isAdminUser = isBotSuperAdmin(userId);

  const superSubState = await getSuperSubStatus().catch(() => null);
  const canCheckoutSuperSub = superSubState ? !superSubState.isSoldOut : false;

  const buttons: any[] = [
    [{ text: "🤖 MAKE YOUR OWN BOT", web_app: { url: mirrorsUrl } } as any],
    [{ text: "🔎 MASS SEARCH", web_app: { url: massRunUrl } } as any],
    [{ text: "ℹ️ Help Center", callback_data: "view_help", style: "primary" } as any],
  ];

  if (isAdminUser) {
    buttons.push([{ text: "👑 Admin Panel", callback_data: "admin_main_menu" } as any]);
  }

  if (canCheckoutSuperSub) {
    buttons.push([{ text: "CHECKOUT SUPER SUBSCRIPTION", callback_data: "checkout_super_sub" } as any]);
  }

  buttons.push([{ text: "🔙 Back to Start", callback_data: "view_start", style: "danger" } as any]);

  const text =
    `⚙️ *More Options*\n\n` +
    `Access bot clones, bulk search, command help${canCheckoutSuperSub ? ", and limited-time offers" : ""}.`;

  const payload = {
    parse_mode: "Markdown",
    _skipSuperSubButton: true,
    reply_markup: { inline_keyboard: buttons },
  };

  if (ctx.callbackQuery && ctx.callbackQuery.message) {
    await ctx.editMessageText(text, payload).catch(() => {});
  } else {
    await ctx.reply(text, payload).catch(() => {});
  }
}

// Limited-Time Super Subscription Offer & FamPay QR Checkout
async function showSuperSubCheckout(ctx: any) {
  const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  const botUsername = ctx.botInfo?.username || "bot";

  if (isGroup) {
    await ctx.reply(
      `🔥 *LIMITED TIME OFFER — SUPER SUBSCRIPTION*\n\nPlease open PM with me to view slots and complete your ₹${SUPER_SUB_PRICE} checkout.`,
      {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [[{ text: "🔥 Open Super Sub Checkout in PM", url: `https://t.me/${botUsername}?start=supersub` }]]
        }
      }
    ).catch(() => {});
    return;
  }

  const userId = String(ctx.from?.id || "");
  if (!userId) return;

  const status = await getSuperSubStatus();
  if (status.isSoldOut) {
    botShopStates.delete(userId);
    await ctx.reply(
      `🔥 *SUPER SUBSCRIPTION — SOLD OUT (3/3)*\n\nAll *${SUPER_SUB_MAX_SLOTS}/${SUPER_SUB_MAX_SLOTS}* limited-time slots have been claimed! Stay tuned for future offers.`,
      {
        parse_mode: "Markdown",
        _skipSuperSubButton: true,
        reply_markup: {
          inline_keyboard: [[{ text: "🛍️ Browse Regular Shop", callback_data: "view_shop" }]]
        }
      } as any
    ).catch(() => {});
    return;
  }

  const existingUser = await BotUser.findOne({ telegramId: userId });
  if (existingUser && isActiveSuperSubscriber(existingUser)) {
    const expDate = existingUser.superSubExpiresAt || existingUser.premiumExpiresAt;
    const expStr = expDate
      ? new Date(expDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
      : "3 Months";
    await ctx.reply(
      `👑 *You Already Have Active Super Subscription!*\n\nYour Super Subscription is active until *${expStr}* with all locked features unlocked and *10× daily credits* on every command.`,
      {
        parse_mode: "Markdown",
        _skipSuperSubButton: true,
        reply_markup: {
          inline_keyboard: [[{ text: "👤 View My Profile", callback_data: "view_profile" }]]
        }
      } as any
    ).catch(() => {});
    return;
  }

  const paymentPurpose = generateUniquePaymentPurpose("ENX");
  botShopStates.set(userId, {
    state: 'awaiting_utr',
    type: 'super_sub',
    productId: SUPER_SUB_PRODUCT_ID,
    amount: SUPER_SUB_PRICE,
    purpose: paymentPurpose,
  });

  const { qrBuffer, qrCodeUrl } = await buildSuperSubUpiQrBuffer(paymentPurpose);

  const captionText =
    `🔥 *LIMITED TIME OFFER — SUPER SUBSCRIPTION* 🔥\n\n` +
    `⏳ *Availability:* Only *${status.remainingSlots} / ${SUPER_SUB_MAX_SLOTS}* slots remaining!\n` +
    `💰 *Offer Price:* *₹${SUPER_SUB_PRICE}* (Valid for *3 Months*)\n\n` +
    `✨ *Included Benefits:*\n` +
    `🔓 *All Locked Features Unlocked* (Private Chat API commands, Paid commands, MAX Mass Search tier & VIP Shop discounts)\n` +
    `⚡ *10× Daily Credits* on ALL commands (\`Normal Credits × 10\`) for 3 Months\n\n` +
    `💳 *Pay via FamPay / UPI ID:* \`${SUPER_SUB_UPI_ID}\`\n` +
    `🔖 *Reference Note / Purpose:* \`${paymentPurpose}\`\n` +
    `Scan the QR code above to pay *₹${SUPER_SUB_PRICE}*.\n` +
    `_(If your UPI app leaves the note blank, paste \`${paymentPurpose}\` into the payment note before paying)_\n\n` +
    `👉 After paying, tap *✅ Verify Payment* below to auto-verify, OR reply with your *12-digit UTR / FamPay Transaction ID*:`;

  const markup = {
    inline_keyboard: [
      [{ text: "✅ Verify Payment", callback_data: "verify_super_sub_purpose" }],
      [{ text: "❌ Cancel Checkout", callback_data: "shop_cancel_payment" }]
    ]
  };

  try {
    await ctx.replyWithPhoto({ source: qrBuffer, filename: `${paymentPurpose}.png` }, {
      caption: captionText,
      parse_mode: "Markdown",
      _skipSuperSubButton: true,
      reply_markup: markup,
    } as any);
  } catch (err: any) {
    console.warn("SuperSub replyWithPhoto failed, sending text fallback:", err?.message);
    await ctx.reply(captionText + `\n\n🖼️ [Payment QR Code](${qrCodeUrl})`, {
      parse_mode: "Markdown",
      _skipSuperSubButton: true,
      reply_markup: markup,
    } as any).catch(() => {});
  }
}

// Logic to handle FamPay UTR / Transaction ID input for Super Subscription checkout
async function handleUtrVerificationInput(ctx: any, userId: string, text: string) {
  const stateData = botShopStates.get(userId);
  if (!stateData || stateData.state !== 'awaiting_utr') return;

  const paymentId = text.trim();

  if (stateData.type === 'super_sub') {
    const waitMsg = await ctx.reply("🔍 *Verifying FamPay payment transaction...* Please wait up to 15 seconds...", {
      parse_mode: "Markdown",
      _skipSuperSubButton: true,
    } as any);

    try {
      const result = await purchaseSuperSubscription({
        telegramId: userId,
        username: ctx.from?.username,
        firstName: ctx.from?.first_name,
        paymentId,
        purpose: stateData.purpose,
        source: 'bot',
      });

      await ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});

      if (!result.ok) {
        if (result.code === 'SOLD_OUT' || result.code === 'ALREADY_OWNED') {
          botShopStates.delete(userId);
          await ctx.reply(`⚠️ *Super Subscription Notice*\n\n${result.error}`, {
            parse_mode: "Markdown",
            _skipSuperSubButton: true,
            reply_markup: { inline_keyboard: [[{ text: "🔙 Go to Start Menu", callback_data: "view_start" }]] }
          } as any);
          return;
        }

        await ctx.reply(
          `⚠️ *Verification Unsuccessful*\n\n${result.error}\n\nMake sure:\n- You paid exact *₹${SUPER_SUB_PRICE}* to \`${SUPER_SUB_UPI_ID}\`\n- You sent either the *12-digit UTR* or the *FamPay Transaction ID*\n\nPlease reply with the correct ID, or cancel checkout:`,
          {
            parse_mode: "Markdown",
            _skipSuperSubButton: true,
            reply_markup: { inline_keyboard: [[{ text: "❌ Cancel Checkout", callback_data: "shop_cancel_payment" }]] }
          } as any
        );
        return;
      }

      botShopStates.delete(userId);
      const expiryStr = result.expiresAt
        ? new Date(result.expiresAt).toLocaleDateString("en-IN", { day: '2-digit', month: 'short', year: 'numeric' })
        : "3 Months";

      await ctx.reply(
        `🎉 *SUPER SUBSCRIPTION ACTIVATED!* 🎉\n\n` +
        `🏆 *Claimed Slot:* #${result.slotNumber} / ${SUPER_SUB_MAX_SLOTS}\n` +
        `💰 *Paid Amount:* ₹${SUPER_SUB_PRICE}\n` +
        `🆔 *Txn ID:* \`${result.txnId}\`\n` +
        `💳 *UTR:* \`${result.utr}\`\n` +
        `⏳ *Valid Until:* *${expiryStr}* (3 Months)\n\n` +
        `✨ *Unlocked For You:*\n` +
        `🔓 All locked features unlocked across the bot & webapps\n` +
        `⚡ *10× Daily Credits* active on every single command!`,
        {
          parse_mode: "Markdown",
          reply_markup: {
            inline_keyboard: [
              [{ text: "👤 View Updated Profile", callback_data: "view_profile" }],
              [{ text: "🔙 Go to Start Menu", callback_data: "view_start" }]
            ]
          }
        }
      );
      return;
    } catch (err: any) {
      await ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
      await ctx.reply(`❌ *FamPay Verification Error*\n\n${err?.message || 'Error checking payment.'}\n\nPlease retry sending your UTR / FamPay Transaction ID or cancel:`, {
        parse_mode: "Markdown",
        _skipSuperSubButton: true,
        reply_markup: { inline_keyboard: [[{ text: "❌ Cancel Checkout", callback_data: "shop_cancel_payment" }]] }
      } as any);
      return;
    }
  }
}

let bot: Telegraf | null = null;

if (process.env.TELEGRAM_BOT_TOKEN) {
  bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
}

export function getBot() {
  return bot;
}

export async function isMemberOfChannel(channelId: string, telegramId: string): Promise<boolean> {
  if (!bot) return false;
  try {
    const cleanId = channelId.trim();
    // Use Number or String appropriately for chat ID
    const chatId = cleanId.startsWith('@') ? cleanId : Number(cleanId);
    const member = await bot.telegram.getChatMember(chatId, Number(telegramId));
    return member.status !== 'left' && member.status !== 'kicked';
  } catch (err: any) {
    console.error(`[Main Bot Channel check fail] For channel: ${channelId} and user: ${telegramId}:`, err.message);
    return false;
  }
}

export async function setupWebhook(url: string) {
  if (!bot) return { success: false, error: "Bot token not configured" };

  let appUrl = url?.replace(/\/$/, "");
  if (appUrl && !appUrl.startsWith("http")) {
    appUrl = "https://" + appUrl;
  }

  if (appUrl && appUrl.startsWith("https://")) {
    try {
      await bot.telegram.setWebhook(`${appUrl}/api/telegram/webhook`);
      console.log(`Telegram Webhook set to ${appUrl}/api/telegram/webhook`);
      return { success: true, url: `${appUrl}/api/telegram/webhook` };
    } catch (error: any) {
      console.error(
        "Failed to set Telegram webhook:",
        error.response?.data || error.message,
      );
      return { success: false, error: error.response?.data || error.message };
    }
  }
  return { success: false, error: "Invalid URL format (HTTPS required)" };
}

export async function initializeBot() {
  if (!bot) return;

  await refreshSuperSubCache().catch(() => {});

  const rawAppUrl =
    process.env.APP_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (rawAppUrl) {
    await setupWebhook(rawAppUrl);
  } else {
    console.warn("Skipping auto-webhook setup. APP_URL is missing.");
  }

  async function executeApiCommand(
    ctx: any,
    userCommand: string,
    param: string,
    cmdDef: any,
    replyOptions: any,
    shouldIncrementCredit: boolean = false,
    isGroupOpt?: boolean,
  ) {
    let isGroup =
      isGroupOpt !== undefined
        ? isGroupOpt
        : ctx.chat &&
          (ctx.chat.type === "group" || ctx.chat.type === "supergroup");
    let groupDoc = null;
    let limitInlineButton: any = null;

    if (shouldIncrementCredit && ctx.from?.id) {
      let uDoc = await BotUser.findOne({ telegramId: String(ctx.from.id) });
      if (uDoc) {
        const today = new Date().toISOString().split("T")[0];
        let usageIndex = uDoc.commandUsage?.findIndex(
          (u: any) => u.command === userCommand,
        );
        if (usageIndex !== undefined && usageIndex >= 0) {
          if (uDoc.commandUsage[usageIndex].lastResetDate !== today) {
            uDoc.commandUsage[usageIndex].used = 1;
            uDoc.commandUsage[usageIndex].lastResetDate = today;
          } else {
            uDoc.commandUsage[usageIndex].used += 1;
          }
        } else {
          if (!uDoc.commandUsage) uDoc.commandUsage = [];
          uDoc.commandUsage.push({
            command: userCommand,
            used: 1,
            lastResetDate: today,
          });
        }
        // Inform Mongoose that array has changed
        uDoc.markModified("commandUsage");
        await uDoc
          .save()
          .catch((e: any) => console.log("Err saving usage:", e.message));
      }
    }

    if (isGroup && ctx.chat?.id) {
      groupDoc = await BotGroup.findOne({ telegramId: String(ctx.chat.id) });
      if (groupDoc) {
        const istOffsetMs = 5.5 * 60 * 60 * 1000;
        const today = new Date(Date.now() + istOffsetMs)
          .toISOString()
          .split("T")[0];

        // Check Main Group (Encore)
        const isMainGroup =
          String(ctx.chat.username).toLowerCase() === "encorexg";
        if (isMainGroup) {
          await groupDoc.save();
        } else {
          // Try mapping owner
          if (!groupDoc.ownerId) {
            try {
              const chatAdmins = await ctx.telegram.getChatAdministrators(
                ctx.chat.id,
              );
              const creator = chatAdmins.find(
                (a: any) => a.status === "creator",
              );
              if (creator) groupDoc.ownerId = String(creator.user.id);
            } catch (e) {} // silent fail if bot has no rights
          }

          let limitCheckedByOwner = false;
          let ownerUsed = 0;
          let ownerLimit = 50;
          let isOwnerUnlimited = false;
          let ownerDocToSave: any = null;

          if (groupDoc.ownerId) {
            // get global settings
            const defaultGrpCredSetting = await Setting.findOne({
              key: "defaultGroupCredits",
            });
            let defaultCredits =
              defaultGrpCredSetting && defaultGrpCredSetting.value != null
                ? Number(defaultGrpCredSetting.value)
                : 50;
            ownerLimit = defaultCredits;

            let ownerDoc = await BotUser.findOne({
              telegramId: groupDoc.ownerId,
            });
            if (!ownerDoc) {
              ownerDoc = await BotUser.create({ telegramId: groupDoc.ownerId });
            }

            if (ownerDoc) {
              limitCheckedByOwner = true;
              ownerDocToSave = ownerDoc;
              isOwnerUnlimited = ownerDoc.isGroupUnlimited || false;

              if (
                ownerDoc.groupCreditsLimit !== undefined &&
                ownerDoc.groupCreditsLimit !== null
              ) {
                ownerLimit = ownerDoc.groupCreditsLimit;
              }

              if (ownerDoc.groupCreditsLastReset !== today) {
                ownerDoc.groupCreditsUsed = 0;
                ownerDoc.groupCreditsLastReset = today;
              }
              ownerUsed = ownerDoc.groupCreditsUsed || 0;
            }
          }

          let limitReached = false;
          let currentUsed = 0;
          let currentLimit = ownerLimit;

          if (!groupDoc.isUnlimited && !isOwnerUnlimited) {
            if (limitCheckedByOwner) {
              currentUsed = ownerUsed;
              currentLimit = ownerLimit;
              if (ownerUsed >= ownerLimit) limitReached = true;
            } else {
              // Fallback legacy behavior
              if (groupDoc.lastResetDate !== today) {
                groupDoc.dailyUsed = 0;
                groupDoc.lastResetDate = today;
              }
              currentUsed = groupDoc.dailyUsed;
              currentLimit = groupDoc.dailyLimit;
              if (groupDoc.dailyUsed >= groupDoc.dailyLimit)
                limitReached = true;
            }
          }

          if (limitReached) {
            await ctx
              .reply(
                `⚠️ *Daily Group Limit Reached*\n\nThis group (or its owner) has used all ${currentLimit} daily group searches. Please wait for tomorrow or contact an admin to increase the limit!`,
                {
                  parse_mode: "Markdown",
                  ...replyOptions,
                  reply_markup: {
                    inline_keyboard: [
                      [
                        {
                          text: "Contact Admin",
                          url: "https://t.me/modifucker",
                          style: "success",
                        } as any,
                      ],
                    ],
                  },
                },
              )
              .catch(() => {});
            await groupDoc.save();
            return; // Block
          }

          if (limitCheckedByOwner && ownerDocToSave) {
            ownerDocToSave.groupCreditsUsed = ownerUsed + 1;
            await ownerDocToSave
              .save()
              .catch((e: any) =>
                console.log("Err saving owner doc:", e.message),
              );
            limitInlineButton = {
              text: `${ownerUsed + 1}/${ownerLimit} owner group credits used!`,
              callback_data: "limit_info",
              style: "danger",
            };
          } else {
            groupDoc.dailyUsed += 1;
            limitInlineButton = {
              text: `${groupDoc.dailyUsed}/${groupDoc.dailyLimit} group searches used!`,
              callback_data: "limit_info",
              style: "danger",
            };
          }
          await groupDoc.save();
        }
      }
    }

    let apiResponseText = "";
    if (cmdDef.isApi && cmdDef.apiUrl) {
      let finalUrl = cmdDef.apiUrl;

      if (finalUrl.includes("{param}") && !param) {
        await ctx
          .reply(
            `⚠️ *Missing Parameter*\n\nPlease provide the required parameter.\nUsage: \`${userCommand} <value>\``,
            replyOptions,
          )
          .catch(() => {});
        return;
      }

      if (param)
        finalUrl = finalUrl.replace("{param}", encodeURIComponent(param));

      try {
        const res = await axios.get(finalUrl, { timeout: 15000 });
        if (typeof res.data === "object") {
          apiResponseText = JSON.stringify(res.data, null, 2);
        } else {
          apiResponseText = String(res.data);
        }
      } catch (e: any) {
        apiResponseText = `Error fetching data: ${e.response?.status ? `Status ${e.response.status}` : e.message}`;
      }
    }

    let finalText = cmdDef.decoratedMessage || "{{api.response}}";
    finalText = finalText.replace(/\\n/g, "\n");
    finalText = finalText.replace(/\{\{api\.response\}\}/g, apiResponseText);

    let inlineButtonsList = [];
    if (cmdDef.inlineButtons && cmdDef.inlineButtons.length > 0) {
      for (let b of cmdDef.inlineButtons) {
        if (b.label && b.url)
          inlineButtonsList.push([{ text: b.label, url: b.url, style: "primary" } as any]);
      }
    }

    if (limitInlineButton) {
      inlineButtonsList.push([limitInlineButton]);
    }

    if (!isGroup) {
      inlineButtonsList.push([
        { text: "🔙 Back to Start", callback_data: "view_start", style: "danger" } as any,
      ]);
    }

    let sentMsg;
    try {
      if (finalText.length > 4000) {
        const buffer = Buffer.from(finalText, "utf-8");
        sentMsg = await ctx.replyWithDocument(
          { source: buffer, filename: `${param ? param : "result"}.txt` },
          {
            caption:
              "⚠️ Response is too large and has been converted to a file.",
            ...replyOptions,
            ...(inlineButtonsList.length > 0 &&
              Markup.inlineKeyboard(inlineButtonsList)),
          },
        );
      } else {
        sentMsg = await ctx.reply(finalText, {
          ...replyOptions,
          ...(inlineButtonsList.length > 0 &&
            Markup.inlineKeyboard(inlineButtonsList)),
        });
      }
    } catch (e: any) {
      console.warn(
        `[executeApiCommand] Primary reply failed (maybe invalid reply Options). Trying fallback without reply_parameters...`,
        e.message,
      );
      // Fallback keeping parse_mode but dropping the reply_parameters which probably failed
      const fallbackOptions = { parse_mode: "Markdown" as const };
      try {
        if (finalText.length > 4000) {
          const buffer = Buffer.from(finalText, "utf-8");
          sentMsg = await ctx.replyWithDocument(
            { source: buffer, filename: `${param ? param : "result"}.txt` },
            {
              caption:
                "⚠️ Response is too large and has been converted to a file.",
              ...fallbackOptions,
              ...(inlineButtonsList.length > 0 &&
                Markup.inlineKeyboard(inlineButtonsList)),
            },
          );
        } else {
          sentMsg = await ctx.reply(finalText, {
            ...fallbackOptions,
            ...(inlineButtonsList.length > 0 &&
              Markup.inlineKeyboard(inlineButtonsList)),
          });
        }
      } catch (err2: any) {
        console.warn(
          `[executeApiCommand] Secondary fallback failed, formatting might be broken:`,
          err2.message,
        );
        // Absolute last resort without any parse mode formatting at all
        if (finalText.length > 4000) {
          const buffer = Buffer.from(finalText, "utf-8");
          sentMsg = await ctx.replyWithDocument(
            { source: buffer, filename: `${param ? param : "result"}.txt` },
            {
              caption:
                "⚠️ Response is too large and has been converted to a file.",
              ...(inlineButtonsList.length > 0 &&
                Markup.inlineKeyboard(inlineButtonsList)),
            },
          );
        } else {
          sentMsg = await ctx.reply(finalText, {
            ...(inlineButtonsList.length > 0 &&
              Markup.inlineKeyboard(inlineButtonsList)),
          });
        }
      }
    }

    Statlog.create({
      commandName: userCommand,
      telegramId: String(ctx.from?.id),
      isGroup:
        isGroupOpt !== undefined
          ? isGroupOpt
          : ctx.chat?.type === "group" || ctx.chat?.type === "supergroup",
      paramValue: param || undefined,
      apiResponse: apiResponseText || undefined,
    }).catch(() => {});

    if (cmdDef.autoDeleteMs && cmdDef.autoDeleteMs > 0 && sentMsg) {
      setTimeout(async () => {
        try {
          await ctx.telegram.deleteMessage(ctx.chat?.id, sentMsg.message_id);
        } catch (err) {
          console.error("Auto delete failed", err);
        }
      }, cmdDef.autoDeleteMs * 1000);
    }
  }

  // Intercept ctx.reply, ctx.replyWithDocument, ctx.replyWithPhoto, and ctx.editMessageText
  // to handle missing replied message AND append CHECKOUT SUPER SUBSCRIPTION CTA until 3/3 sold out
  bot.use(async (ctx, next) => {
    const isGroupChat = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
    const botUsername = ctx.botInfo?.username;

    const originalReply = ctx.reply;
    if (originalReply) {
      ctx.reply = async function (this: any, text: any, extra: any) {
        const enrichedExtra = appendSuperSubButtonToExtra(extra, isGroupChat, botUsername);
        try {
          return await originalReply.call(this, text, enrichedExtra);
        } catch (err: any) {
          if (err.message && err.message.includes("message to be replied not found")) {
            console.warn("[Telegraf Reply Interceptor] message to be replied not found, retrying without reply parameters...");
            const cleanExtra = { ...enrichedExtra };
            delete cleanExtra.reply_parameters;
            delete cleanExtra.reply_to_message_id;
            return await originalReply.call(this, text, cleanExtra);
          }
          throw err;
        }
      };
    }
    const originalReplyWithDocument = ctx.replyWithDocument;
    if (originalReplyWithDocument) {
      ctx.replyWithDocument = async function (this: any, doc: any, extra: any) {
        const enrichedExtra = appendSuperSubButtonToExtra(extra, isGroupChat, botUsername);
        try {
          return await originalReplyWithDocument.call(this, doc, enrichedExtra);
        } catch (err: any) {
          if (err.message && err.message.includes("message to be replied not found")) {
            console.warn("[Telegraf ReplyWithDocument Interceptor] message to be replied not found, retrying without reply parameters...");
            const cleanExtra = { ...enrichedExtra };
            delete cleanExtra.reply_parameters;
            delete cleanExtra.reply_to_message_id;
            return await originalReplyWithDocument.call(this, doc, cleanExtra);
          }
          throw err;
        }
      };
    }
    const originalReplyWithPhoto = ctx.replyWithPhoto;
    if (originalReplyWithPhoto) {
      ctx.replyWithPhoto = async function (this: any, photo: any, extra: any) {
        const enrichedExtra = appendSuperSubButtonToExtra(extra, isGroupChat, botUsername);
        return await originalReplyWithPhoto.call(this, photo, enrichedExtra);
      };
    }
    const originalEditMessageText = ctx.editMessageText;
    if (originalEditMessageText) {
      ctx.editMessageText = async function (this: any, text: any, extra: any) {
        const enrichedExtra = appendSuperSubButtonToExtra(extra, isGroupChat, botUsername);
        return await originalEditMessageText.call(this, text, enrichedExtra);
      };
    }
    return next();
  });

  // Middleware to track users & groups and check bans
  bot.use(async (ctx, next) => {
    if (!ctx.chat) return next();

    try {
      const isGroup =
        ctx.chat.type === "group" || ctx.chat.type === "supergroup";
      const telegramId = String(ctx.chat.id);

      if (isGroup) {
        let group = await BotGroup.findOne({ telegramId });
        if (!group) {
          group = await BotGroup.create({ telegramId, title: ctx.chat.title });
        }
        if (group.isBanned) return; // Silent drop if banned
        group.interactions += 1;
        try {
          const mCount = await ctx.telegram.getChatMembersCount(ctx.chat.id);
          group.memberCount = mCount || 0;
        } catch (e) {}
        await group.save();

        // Also grab user if they speak in group to check for ban
        if (ctx.from) {
          let u = await BotUser.findOne({ telegramId: String(ctx.from.id) });
          if (u && u.isBanned) return;
        }
      } else {
        let user = await BotUser.findOne({ telegramId: String(ctx.from?.id) });
        if (!user && ctx.from) {
          user = await BotUser.create({
            telegramId: String(ctx.from.id),
            username: ctx.from.username,
            firstName: ctx.from.first_name,
            hasStartedBot: true, // they started it in private
          });
        }
        if (user && user.isBanned) return;
        if (user) {
          user.interactions += 1;
          if (!user.hasStartedBot) user.hasStartedBot = true; // Ensure they are marked started
          await user.save();
        }
      }
    } catch (e) {
      console.error("Error tracking user/group", e);
    }

    return next();
  });

  // Global Bot Maintenance Check Middleware
  bot.use(async (ctx, next) => {
    // Only intercept messages or callback queries
    if (!ctx.message && !ctx.callbackQuery) {
      return next();
    }

    try {
      const setting = await Setting.findOne({ key: 'botMaintenanceMode' });
      if (setting && setting.value === true) {
        // Admins bypass maintenance mode to allow configuration/updates
        const userId = ctx.from?.id;
        if (userId) {
          const userDoc = await BotUser.findOne({ telegramId: String(userId) });
          if (userDoc && userDoc.isAdmin) {
            return next();
          }
        }

        const maintenanceText = "⚠️ *Bot is on maintenance! This service is suspended temporary!*";
        if (ctx.callbackQuery) {
          await ctx.answerCbQuery("⚠️ Bot is on maintenance! This service is suspended temporary!", { show_alert: true }).catch(() => {});
          return;
        } else {
          await ctx.reply(maintenanceText, { parse_mode: "Markdown" }).catch(() => {});
          return;
        }
      }
    } catch (err) {
      console.error("Error in bot maintenance middleware", err);
    }
    return next();
  });

  bot.action(/^block_admin_login:(.+)$/, async (ctx) => {
    const otpCode = ctx.match ? ctx.match[1] : '';
    try {
      const { handleBlockAdminLoginFromTelegram } = await import("./api.js");
      const res = await handleBlockAdminLoginFromTelegram(otpCode);

      await ctx.answerCbQuery(
        "🚨 LOGIN ATTEMPT BLOCKED!\nThe OTP has been invalidated and the requesting IP has been locked for 24 hours.",
        { show_alert: true }
      ).catch(() => {});

      const blockedIpText = res.blockedIp ? `\n🌐 *Blocked IP:* \`${res.blockedIp}\`` : '';
      await ctx.editMessageText(
        `⛔ *LOGIN ATTEMPT BLOCKED BY ADMIN*\n\nThis admin login request has been **REJECTED AND BLOCKED** by Admin.${blockedIpText}\n\n• OTP code invalidated\n• Requesting IP address locked for 24 hours`,
        { parse_mode: "Markdown" }
      ).catch(() => {});
    } catch (err: any) {
      console.error("Error in block_admin_login callback handler:", err);
      await ctx.answerCbQuery("Error processing block request.", { show_alert: true }).catch(() => {});
    }
  });

  bot.action("limit_info", async (ctx) => {
    return ctx
      .answerCbQuery(
        "This is the daily group search limit. Contact an admin to upgrade!",
        { show_alert: true },
      )
      .catch(() => {});
  });

  bot.action(/^check_sub:(.+)$/, async (ctx) => {
    const actionId = ctx.match[1];
    console.log(`[check_sub] Action triggered with ID: ${actionId}`);

    try {
      const pending = await PendingAction.findOne({ actionId });
      if (!pending) {
        console.log(`[check_sub] Pending action not found for ID: ${actionId}`);
        return ctx.answerCbQuery(
          "Session expired. Please run the command again!",
          { show_alert: true },
        );
      }

      // Authorization guard: Make sure the guy clicking is the guy who ran it!
      if (String(ctx.from?.id) !== pending.telegramId) {
        console.log(
          `[check_sub] Auth guard failed: ${ctx.from?.id} vs ${pending.telegramId}`,
        );
        return ctx.answerCbQuery(
          "⚠️ This button is not for you! Please run your own command.",
          { show_alert: true },
        );
      }

      let forceChannelsSetting = await Setting.findOne({
        key: "forceChannels",
      });
      let requiredChannels = forceChannelsSetting?.value || [];
      console.log(`[check_sub] Required channels:`, requiredChannels);

      let notJoined: any[] = [];
      if (requiredChannels.length > 0 && ctx.from) {
        for (const channel of requiredChannels) {
          const channelId = typeof channel === "string" ? channel : channel.id;
          try {
            const member = await ctx.telegram.getChatMember(
              channelId,
              ctx.from.id,
            );
            if (member.status === "left" || member.status === "kicked") {
              notJoined.push(channel);
            }
          } catch (e) {
            notJoined.push(channel);
          }
        }
      }

      if (notJoined.length > 0) {
        console.log(
          `[check_sub] User still not joined. Channels missed:`,
          notJoined,
        );
        return ctx.answerCbQuery("You have NOT joined all required channels!", {
          show_alert: true,
        });
      }

      // User has joined! Clear the forced message
      console.log(`[check_sub] All channels joined. Executing...`);
      await ctx.answerCbQuery("Verification successful! Processing...");

      try {
        await ctx.deleteMessage();
      } catch (e) {
        console.log(
          `[check_sub] Could not delete original message, continuing anyway.`,
          e,
        );
      }

      const cmdDef = await Command.findOne({ command: pending.command });
      if (!cmdDef) {
        console.log(
          `[check_sub] Command definition not found: ${pending.command}`,
        );
        return;
      }
      // Use reply_to_message_id for older telegraf, and reply_parameters for new APIs. We include both to be safe.
      const replyOptions = {
        parse_mode: "Markdown",
        reply_to_message_id: pending.messageId, // standard telegraf way
        reply_parameters: pending.messageId
          ? { message_id: pending.messageId }
          : undefined,
      };

      const userDoc = await BotUser.findOne({
        telegramId: String(ctx.from?.id),
      });
      const shouldIncrementCredit =
        cmdDef.isCreditBased && (!userDoc || !userDoc.isAdmin);

      await executeApiCommand(
        ctx,
        pending.command,
        pending.param || "",
        cmdDef,
        replyOptions,
        shouldIncrementCredit,
      );
      console.log(`[check_sub] API Command executed via callback.`);
    } catch (err) {
      console.error("[check_sub] Fatal Error:", err);
      await ctx
        .answerCbQuery("Error verifying subscriptions. Try again.")
        .catch(() => {});
    }
  });

  async function showHelp(ctx: any) {
    try {
      const isGroup =
        ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
      const replyOptions: any = { parse_mode: "Markdown" };
      if (!ctx.callbackQuery && ctx.message)
        replyOptions.reply_parameters = { message_id: ctx.message.message_id };

      if (!isGroup) {
        const commands = await Command.find({});
        const defaultGrpCredSetting = await Setting.findOne({
          key: "defaultGroupCredits",
        });
        const defaultCredits =
          defaultGrpCredSetting?.value != null
            ? Number(defaultGrpCredSetting.value)
            : 50;

        let txt = "🤖 *How to use ENCORE XOSINT*\n\n";
        txt +=
          "This bot provides various advanced search and utility commands. \n\n";

        txt += "📊 *Command Types*\n";
        txt +=
          "🟢 *Normal (Free):* Free to use without any credit restrictions.\n";
        txt +=
          "⚡️ *Credit-Based:* You have a limited number of daily uses for these specific commands.\n";
        txt += "💎 *Premium:* Exclusive commands for paid users only.\n\n";

        txt += "👥 *Group Credits System*\n";
        txt += `If you add this bot to your own groups, there is a global limit of ${defaultCredits} group searches per day. This limit is tied to YOU as the owner and is shared across ALL your groups combined.\n\n`;

        txt +=
          "✨ Use `/profile` to check your exact global/command credit usage.\n\n";

        txt +=
          "↗️ *Join our Main Group:* [ENCOREX GROUP](https://t.me/encorexg)\n\n";

        txt += "⚡️ *Available Commands*\n\n";
        for (const c of commands) {
          let icon = "🟢";
          if (c.isPremium) icon = "💎";
          else if (c.isCreditBased) icon = "⚡️";
          txt += `${icon} \`${c.command}\` - ${c.description || "No description"}\n`;
        }

        const markup = {
          inline_keyboard: [
            [
              { text: "⚙️ More Options", callback_data: "view_more_options" } as any,
              { text: "🔙 Back to Start", callback_data: "view_start", style: "danger" } as any,
            ],
          ],
        };

        if (ctx.callbackQuery && ctx.callbackQuery.message) {
          await ctx.editMessageText(txt, {
            ...replyOptions,
            link_preview_options: { is_disabled: true },
            reply_markup: markup,
          });
        } else {
          await ctx.reply(txt, {
            ...replyOptions,
            link_preview_options: { is_disabled: true },
            reply_markup: markup,
          });
        }
      } else {
        await ctx.reply(
          "Please message me in private with `/help` for a full list of commands and instructions!",
          replyOptions,
        );
      }
      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
    } catch (e: any) {
      console.log("Help error:", e.message);
      if (ctx.callbackQuery)
        await ctx.answerCbQuery("Error loading help").catch(() => ({}));
    }
  }

  async function showProfile(ctx: any) {
    try {
      if (ctx.chat?.type !== "private") {
        const replyOpts = ctx.callbackQuery
          ? {}
          : { reply_parameters: { message_id: ctx.message.message_id } };
        return await ctx.reply(
          "Please use this command in private chat.",
          replyOpts,
        );
      }

      const userId = String(ctx.from.id);
      let userDoc = await BotUser.findOne({ telegramId: userId });
      if (!userDoc) {
        userDoc = await BotUser.create({
          telegramId: userId,
          firstName: ctx.from.first_name,
        });
      }

      const defaultGrpCredSetting = await Setting.findOne({
        key: "defaultGroupCredits",
      });
      let defaultGrpCredits =
        defaultGrpCredSetting?.value != null
          ? Number(defaultGrpCredSetting.value)
          : 50;

      const istOffsetMs = 5.5 * 60 * 60 * 1000;
      const today = new Date(Date.now() + istOffsetMs)
        .toISOString()
        .split("T")[0];

      let grpLimit =
        userDoc.groupCreditsLimit !== undefined &&
        userDoc.groupCreditsLimit !== null
          ? userDoc.groupCreditsLimit
          : defaultGrpCredits;
      let grpUsed =
        userDoc.groupCreditsLastReset === today
          ? userDoc.groupCreditsUsed || 0
          : 0;
      let grpStatus = userDoc.isGroupUnlimited
        ? "Unlimited"
        : `${grpUsed}/${grpLimit} used`;

      const superSubActive = isActiveSuperSubscriber(userDoc);
      let activeTierName = superSubActive ? "Super Subscription (10x Credits)" : "Premium";
      if (!superSubActive && userDoc.premiumTier) {
        try {
          const tiersSetting = await Setting.findOne({ key: 'subscriptionTiers' });
          if (tiersSetting && Array.isArray(tiersSetting.value)) {
            const matched = tiersSetting.value.find((t: any) => t.id === userDoc.premiumTier);
            if (matched) activeTierName = matched.name;
          }
        } catch (e) {}
      }

      let profileText = `👤 *Your Profile*\n\n`;
      profileText += `🔑 *Telegram ID:* \`${userId}\`\n`;
      profileText += `👑 *Role:* ${userDoc.isAdmin ? "Admin" : superSubActive ? "🔥 Super Subscriber (10x Credits)" : userDoc.isPremium ? `Premium (${activeTierName})` : "Free User"}\n`;
      if (userDoc.isPremium || superSubActive) {
        const expiryDate = (userDoc.superSubExpiresAt || userDoc.premiumExpiresAt) ? new Date(userDoc.superSubExpiresAt || userDoc.premiumExpiresAt) : null;
        const expiryStr = expiryDate 
          ? expiryDate.toLocaleDateString("en-IN", { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
          : "Unlimited";
        profileText += `⏳ *Subscription Expiry:* \`${expiryStr}\`\n`;
      }
      profileText += `💳 *INR Wallet Balance:* ₹${Number(userDoc.inrBalance || 0).toFixed(2)}\n`;
      profileText += `💰 *ENC Coins:* ${userDoc.encCoins || 0}\n\n`;

      profileText += `👥 *Personal Group Credits (Daily)*\n`;
      profileText += `• ${grpStatus}\n\n`;

      const creditCmds = await Command.find({ isCreditBased: true });
      if (creditCmds.length > 0) {
        profileText += `⚡️ *Command Credits${superSubActive ? " (10× Super Multiplier Active)" : ""}*\n`;
        for (const cmd of creditCmds) {
          let override = userDoc.commandCredits?.find(
            (c: any) => c.command === cmd.command,
          );
          let usage = userDoc.commandUsage?.find(
            (u: any) => u.command === cmd.command,
          );
          let usedToday =
            usage && usage.lastResetDate === today ? usage.used : 0;
          let limit = getEffectiveCommandDailyLimit(userDoc, cmd.defaultDailyCredits, override?.dailyLimit);
          let isUnlimited = override ? override.isUnlimited : false;
          let cmdStat = isUnlimited ? "Unlimited" : `${usedToday}/${limit}`;

          const commonBalance = userDoc.commonCredits
            ? userDoc.commonCredits.get(cmd.command) || 0
            : 0;
          profileText += `• \`${cmd.command}\`: Daily: \`${cmdStat}\` | Additional: *${commonBalance}*\n`;
        }
      }

      // If this is from a callback edit message, otherwise reply
      const appUrl = getAppUrl();

      const earnButton = {
        text: "💸 Earn ENC",
        url: `https://t.me/${ctx.botInfo?.username || "bot"}?start=earn`,
        style: "success",
      };

      const replyMarkup = {
        inline_keyboard: [
          [
            {
              text: `💰 Balance: ₹${Number(userDoc.inrBalance || 0).toFixed(2)}`,
              callback_data: "view_balance",
              style: "primary",
            } as any,
            earnButton as any,
          ],
          [
            {
              text: "➕ Add Bot to Group",
              url: `https://t.me/${ctx.botInfo?.username || "bot"}?startgroup=true`,
              style: "primary",
            } as any,
          ],
          [
            {
              text: "📊 My Groups Stats",
              callback_data: "view_my_groups",
              style: "success",
            } as any,
          ],
          [
            {
              text: "📜 Purchase History",
              callback_data: "view_purchase_history",
              style: "success",
            } as any,
          ],
          [{ text: "🔙 Back to Main", callback_data: "view_start", style: "danger" } as any],
        ],
      };

      if (ctx.callbackQuery && ctx.callbackQuery.message) {
        await ctx.editMessageText(profileText, {
          parse_mode: "Markdown",
          reply_markup: replyMarkup,
        });
      } else {
        await ctx.reply(profileText, {
          parse_mode: "Markdown",
          reply_markup: replyMarkup,
          reply_parameters: ctx.message
            ? { message_id: ctx.message.message_id }
            : undefined,
        });
      }

      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
    } catch (e: any) {
      console.log("Profile error:", e.message);
      if (ctx.callbackQuery)
        await ctx.answerCbQuery("Error loading profile").catch(() => ({}));
    }
  }

  bot.action("view_profile", showProfile);

  bot.action("view_purchase_history", async (ctx) => {
    try {
      const userId = String(ctx.from?.id);
      const userDoc = await BotUser.findOne({ telegramId: userId });
      if (!userDoc) {
        await ctx.answerCbQuery("User profile not found").catch(() => ({}));
        return;
      }

      let histText = "📜 *Your Purchase History* 📜\n\n";
      const history = userDoc.purchaseHistory || [];

      if (history.length === 0) {
        histText += "ℹ️ _You haven't made any purchases yet. Use_ /shop _to unlock premium tools!_";
      } else {
        const sortedHistory = [...history].sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 8);
        
        sortedHistory.forEach((item: any, idx: number) => {
          const dateStr = item.date ? new Date(item.date).toLocaleDateString("en-IN", { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : "N/A";
          histText += `*${idx + 1}. ${item.productName || item.productId}*\n`;
          histText += `   📅 Date: \`${dateStr}\` | 💰 Price: *₹${item.price}*\n`;
          histText += `   🆔 UTR: \`${item.utr || item.transactionId || 'Completed'}\`\n\n`;
        });
        
        if (history.length > 8) {
          histText += `_Showing latest 8 of ${history.length} transactions._`;
        }
      }

      await ctx.editMessageText(histText, {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [
            [{ text: "👤 Back to Profile", callback_data: "view_profile" }],
            [{ text: "🔙 Go to Start Menu", callback_data: "view_start" }]
          ]
        }
      }).catch(() => {});
      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
    } catch (err: any) {
      console.error("Purchase history action err:", err);
      if (ctx.callbackQuery) await ctx.answerCbQuery("Error loading purchase history").catch(() => ({}));
    }
  });

  bot.action("view_my_groups", async (ctx) => {
    try {
      const userId = String(ctx.from?.id);
      const groups = await BotGroup.find({ ownerId: userId }).sort({
        interactions: -1,
      });

      if (groups.length === 0) {
        await ctx
          .answerCbQuery("You have not added the bot to any groups yet.", {
            show_alert: true,
          })
          .catch(() => ({}));
        return;
      }

      let txt = `🏰 *Your Groups*\n\n`;

      groups.forEach((g: any, i: number) => {
        txt += `${i + 1}. *${g.title || "Unknown Group"}*\n`;
        txt += `   └ ID: \`${g.telegramId}\`\n`;

        const used = g.dailyUsed || 0;
        const limit = g.dailyLimit || 50;
        txt += `   └ Daily Used: ${used} / ${limit}\n`;

        // Generate an inline text-based progress bar
        const ratio = limit > 0 ? used / limit : 0;
        const filledBars = Math.min(Math.max(Math.round(ratio * 10), 0), 10);
        const emptyBars = 10 - filledBars;
        const barStr = "█".repeat(filledBars) + "░".repeat(emptyBars);
        const percentage = Math.round(ratio * 100);

        txt += `   └ Usage: \`${barStr}\` ${percentage}%\n`;
        txt += `   └ Total Interactions: ${g.interactions}\n\n`;
      });

      await ctx.editMessageText(txt, {
        parse_mode: "Markdown",
        link_preview_options: { is_disabled: false },
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "🔙 Back to Profile",
                callback_data: "view_profile",
                style: "danger",
              } as any,
            ],
          ],
        },
      });
      await ctx.answerCbQuery().catch(() => ({}));
    } catch (e: any) {
      console.log("My Groups error:", e.message);
      await ctx.answerCbQuery("Error loading groups").catch(() => ({}));
    }
  });

  bot.action("view_help", showHelp);

  bot.action("view_more_options", async (ctx) => {
    try {
      await showMoreOptionsMenu(ctx);
      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
    } catch (e: any) {
      console.log("More options error:", e.message);
      if (ctx.callbackQuery) await ctx.answerCbQuery("Error loading options").catch(() => ({}));
    }
  });

  bot.action("view_start", async (ctx) => {
    try {
      const isGroup =
        ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
      if (!isGroup) {
        await showStartMenu(ctx);
      }
      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
    } catch (e: any) {
      console.log("Start error:", e.message);
      if (ctx.callbackQuery)
        await ctx.answerCbQuery("Error loading start").catch(() => ({}));
    }
  });

  bot.action("view_balance", async (ctx) => {
    await showBalanceMenu(ctx);
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.action("view_shop", async (ctx) => {
    await showBotShopMenu(ctx);
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.action("checkout_super_sub", async (ctx) => {
    try {
      const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
      const botUsername = ctx.botInfo?.username || "bot";
      if (isGroup) {
        await ctx.answerCbQuery("Opening Super Subscription checkout in PM...", {
          url: `https://t.me/${botUsername}?start=supersub`,
        } as any).catch(() => {});
        return;
      }
      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
      await showSuperSubCheckout(ctx);
    } catch (err) {
      console.error("checkout_super_sub action error:", err);
      if (ctx.callbackQuery) await ctx.answerCbQuery("Error opening Super Subscription checkout").catch(() => ({}));
    }
  });

  bot.action("verify_super_sub_purpose", async (ctx) => {
    const userId = String(ctx.from?.id || "");
    const stateData = botShopStates.get(userId);
    if (!stateData || stateData.type !== "super_sub" || !stateData.purpose) {
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery("Checkout session expired. Please open Super Subscription again.", { show_alert: true }).catch(() => {});
      }
      return;
    }

    if (ctx.callbackQuery) {
      await ctx.answerCbQuery("Checking FamPay payment...").catch(() => {});
    }

    const waitMsg = await ctx.reply(`🔍 *Auto-verifying payment for* \`${stateData.purpose}\`... Please wait...`, {
      parse_mode: "Markdown",
      _skipSuperSubButton: true,
    } as any);

    try {
      const result = await purchaseSuperSubscription({
        telegramId: userId,
        username: ctx.from?.username,
        firstName: ctx.from?.first_name,
        purpose: stateData.purpose,
        source: "bot",
      });

      await ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});

      if (!result.ok) {
        if (result.code === "SOLD_OUT" || result.code === "ALREADY_OWNED") {
          botShopStates.delete(userId);
          await ctx.reply(`⚠️ *Super Subscription Notice*\n\n${result.error}`, {
            parse_mode: "Markdown",
            _skipSuperSubButton: true,
            reply_markup: { inline_keyboard: [[{ text: "🔙 Go to Start Menu", callback_data: "view_start" }]] },
          } as any);
          return;
        }

        await ctx.reply(
          `⚠️ *No Payment Found Yet for* \`${stateData.purpose}\`\n\nIf you just paid, wait 3–5 seconds and tap *Verify Payment* again.\n\nOtherwise, **reply here with your 12-digit UTR OR FamPay Transaction ID** to verify manually:`,
          {
            parse_mode: "Markdown",
            _skipSuperSubButton: true,
            reply_markup: {
              inline_keyboard: [
                [{ text: "🔄 Retry Auto-Verify", callback_data: "verify_super_sub_purpose" }],
                [{ text: "❌ Cancel Checkout", callback_data: "shop_cancel_payment" }],
              ],
            },
          } as any
        );
        return;
      }

      botShopStates.delete(userId);
      const expiryStr = result.expiresAt
        ? new Date(result.expiresAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
        : "3 Months";

      await ctx.reply(
        `🎉 *SUPER SUBSCRIPTION ACTIVATED!* 🎉\n\n` +
        `🏆 *Claimed Slot:* #${result.slotNumber} / ${SUPER_SUB_MAX_SLOTS}\n` +
        `💰 *Paid Amount:* ₹${SUPER_SUB_PRICE}\n` +
        `🆔 *Txn ID:* \`${result.txnId}\`\n` +
        `💳 *UTR:* \`${result.utr}\`\n` +
        `⏳ *Valid Until:* *${expiryStr}* (3 Months)\n\n` +
        `✨ *Unlocked For You:*\n` +
        `🔓 All locked features unlocked across the bot & webapps\n` +
        `⚡ *10× Daily Credits* active on every single command!`,
        {
          parse_mode: "Markdown",
          reply_markup: {
            inline_keyboard: [
              [{ text: "👤 View Updated Profile", callback_data: "view_profile" }],
              [{ text: "🔙 Go to Start Menu", callback_data: "view_start" }],
            ],
          },
        }
      );
    } catch (err: any) {
      await ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
      await ctx.reply(
        `❌ *Verification Error*\n\n${err?.message || "Could not auto-verify."}\n\nPlease retry or reply directly with your **UTR / FamPay Transaction ID**:`,
        {
          parse_mode: "Markdown",
          _skipSuperSubButton: true,
          reply_markup: {
            inline_keyboard: [
              [{ text: "🔄 Retry Auto-Verify", callback_data: "verify_super_sub_purpose" }],
              [{ text: "❌ Cancel Checkout", callback_data: "shop_cancel_payment" }],
            ],
          },
        } as any
      );
    }
  });

  bot.action("shop_cancel_payment", async (ctx) => {
    const userId = String(ctx.from?.id);
    botShopStates.delete(userId);
    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.callbackQuery.message.message_id).catch(() => {});
    }
    await ctx.reply("❌ Checkout canceled.", {
      reply_markup: {
        inline_keyboard: [[{ text: "🔙 Go to Start Menu", callback_data: "view_start" }]]
      }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // ==========================================
  // IN-BOT SUPER ADMIN PANEL ACTIONS & ROUTERS
  // ==========================================
  bot.action("admin_main_menu", async (ctx) => {
    try {
      await showAdminMainMenu(ctx);
      if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
    } catch (err: any) {
      console.error("Admin main menu error:", err);
      if (ctx.callbackQuery) await ctx.answerCbQuery("Error loading admin menu").catch(() => ({}));
    }
  });

  bot.action("adm_search_user", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'search_user' });
    const txt = `🔍 *Search User in Database*\n\nPlease send the **Telegram ID** (e.g. \`8033206631\`) or **@username** of the user you want to inspect:\n\n_(You can type and send it in chat now)_`;
    const markup = {
      inline_keyboard: [[{ text: "❌ Cancel", callback_data: "admin_main_menu" }]]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Direct Add Credits: Enter user ID, command, and amount
  bot.action("adm_add_credits_direct", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'add_credits_direct' });
    const txt = `⚡ *Add Credits to User*\n\n` +
      `Please send the User ID (or @username), Command Name, and Amount in chat:\n\n` +
      `👉 **Format:** \`<userId> <command> <amount>\`\n` +
      `👉 **Example:** \`8033206631 /phone 50\`\n` +
      `👉 **Example:** \`@username num 100\`\n\n` +
      `_(Or type \`/cancel\` to return to admin panel)_`;

    const markup = {
      inline_keyboard: [
        [{ text: "🔍 Search & Select User First", callback_data: "adm_search_user" }],
        [{ text: "❌ Cancel", callback_data: "admin_main_menu" }]
      ]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Direct Remove Credits: Enter user ID, command, and amount
  bot.action("adm_sub_credits_direct", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'sub_credits_direct' });
    const txt = `➖ *Remove Credits from User*\n\n` +
      `Please send the User ID (or @username), Command Name, and Amount to deduct:\n\n` +
      `👉 **Format:** \`<userId> <command> <amount>\`\n` +
      `👉 **Example:** \`8033206631 /phone 20\`\n` +
      `👉 **Example:** \`@username num 30\`\n\n` +
      `_(Or type \`/cancel\` to return to admin panel)_`;

    const markup = {
      inline_keyboard: [
        [{ text: "🔍 Search & Select User First", callback_data: "adm_search_user" }],
        [{ text: "❌ Cancel", callback_data: "admin_main_menu" }]
      ]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.action("adm_credits_menu", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'add_credits_direct' });
    const txt = `⚡ *Add / Remove Command Credits*\n\nYou can send the command in chat directly or enter the user details:\n\n` +
      `👉 **Add Credits:**\n\`/addcredits <userId> <command> <amount>\`\n_Example:_ \`/addcredits 8033206631 /phone 50\`\n\n` +
      `👉 **Remove Credits:**\n\`/removecredits <userId> <command> <amount>\`\n_Example:_ \`/removecredits 8033206631 /phone 20\`\n\n` +
      `👉 **Set Daily Limit:**\n\`/setcredits <userId> <command> <limit>\`\n_Example:_ \`/setcredits 8033206631 /phone 100\`\n\n` +
      `Or send: \`<userId> <command> <amount>\` right now:`;

    const markup = {
      inline_keyboard: [
        [{ text: "⚡ Add Credits", callback_data: "adm_add_credits_direct" }, { text: "➖ Remove Credits", callback_data: "adm_sub_credits_direct" }],
        [{ text: "🔍 Search & Select User First", callback_data: "adm_search_user" }],
        [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
      ]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.action("adm_coins_prompt", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'set_coins_prompt' });
    const txt = `🪙 *Edit ENC Coins Balance*\n\nPlease send the **User ID** (or @username) and **Coins** in chat:\n\n` +
      `• **Set Exact Balance:** \`<userId> <coins>\` (e.g. \`8033206631 500\`)\n` +
      `• **Add Coins:** \`<userId> +<amount>\` (e.g. \`8033206631 +100\`)\n` +
      `• **Deduct Coins:** \`<userId> -<amount>\` (e.g. \`8033206631 -50\`)\n\n` +
      `Or slash commands: \`/setcoins <userId> <amount>\` | \`/addcoins <userId> <amount>\``;
    const markup = {
      inline_keyboard: [[{ text: "❌ Cancel", callback_data: "admin_main_menu" }]]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Quick ENC Coin Menu on user card
  bot.action(/^adm_coin_menu:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    const txt = `🪙 *Edit ENC Coins Balance*\n\n` +
      `• User: \`${targetUserId}\` (${user.firstName || 'N/A'})\n` +
      `• Current Coins: *${user.encCoins || 0}* Coins\n\n` +
      `Choose a quick adjustment or set custom amount:`;

    const markup = {
      inline_keyboard: [
        [
          { text: "+50 Coins", callback_data: `adm_quick_coin:${targetUserId}:50` },
          { text: "+100 Coins", callback_data: `adm_quick_coin:${targetUserId}:100` },
          { text: "+500 Coins", callback_data: `adm_quick_coin:${targetUserId}:500` }
        ],
        [
          { text: "-50 Coins", callback_data: `adm_quick_coin:${targetUserId}:-50` },
          { text: "Reset to 0", callback_data: `adm_quick_coin:${targetUserId}:0_set` },
          { text: "✏️ Custom Amount", callback_data: `adm_coin:${targetUserId}` }
        ],
        [
          { text: "🔙 Back to User Card", callback_data: `adm_view_u:${targetUserId}` }
        ]
      ]
    };

    await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Quick coin action handler
  bot.action(/^adm_quick_coin:([^:]+):(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const act = ctx.match[2];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    if (act === '0_set') {
      user.encCoins = 0;
    } else {
      const delta = parseInt(act);
      user.encCoins = Math.max(0, (user.encCoins || 0) + delta);
    }
    await user.save();

    await ctx.answerCbQuery(`🪙 Coins updated! Balance: ${user.encCoins}`).catch(() => ({}));
    const { text, markup } = await renderAdminUserProfile(user);
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
  });

  // VIP options menu on user card
  bot.action(/^adm_vip_menu:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    const expiryStr = user.isPremium
      ? (user.premiumExpiresAt ? new Date(user.premiumExpiresAt).toLocaleDateString("en-IN") : "Lifetime")
      : "Not VIP";

    const txt = `👑 *Manage VIP Membership*\n\n` +
      `• User: \`${targetUserId}\` (${user.firstName || 'N/A'})\n` +
      `• Status: *${user.isPremium ? "⭐ VIP Active" : "Standard User"}*\n` +
      `• Expiry: \`${expiryStr}\`\n\n` +
      `Select duration to grant or revoke:`;

    const markup = {
      inline_keyboard: [
        [
          { text: "⭐ 7 Days", callback_data: `adm_quick_vip:${targetUserId}:7` },
          { text: "⭐ 30 Days", callback_data: `adm_quick_vip:${targetUserId}:30` }
        ],
        [
          { text: "⭐ 90 Days", callback_data: `adm_quick_vip:${targetUserId}:90` },
          { text: "🌟 Lifetime", callback_data: `adm_quick_vip:${targetUserId}:9999` }
        ],
        [
          { text: "❌ Revoke VIP Access", callback_data: `adm_quick_vip:${targetUserId}:0` }
        ],
        [
          { text: "🔙 Back to User Card", callback_data: `adm_view_u:${targetUserId}` }
        ]
      ]
    };

    await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Quick VIP duration action
  bot.action(/^adm_quick_vip:([^:]+):(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const days = parseInt(ctx.match[2]);
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    if (days <= 0) {
      user.isPremium = false;
      user.premiumExpiresAt = undefined;
      user.premiumTier = null;
      await ctx.answerCbQuery("❌ VIP Revoked").catch(() => ({}));
    } else {
      user.isPremium = true;
      user.premiumExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      user.premiumTier = 'premium';
      await ctx.answerCbQuery(`👑 VIP Granted for ${days > 1000 ? 'Lifetime' : days + ' days'}!`).catch(() => ({}));
    }
    await user.save();

    const { text, markup } = await renderAdminUserProfile(user);
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
  });

  // Reset daily usage for user
  bot.action(/^adm_reset_usage:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    user.commandUsage = [];
    user.groupCreditsUsed = 0;
    await user.save();

    await ctx.answerCbQuery("🔄 Today's command usage reset to 0!").catch(() => ({}));
    const { text, markup } = await renderAdminUserProfile(user);
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
  });

  // In-Bot Broadcast announcement prompt
  bot.action("adm_broadcast_prompt", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'broadcast_prompt' });
    const txt = `📢 *Broadcast Announcement to All Users*\n\n` +
      `Please send the announcement message you want to broadcast in chat right now.\n\n` +
      `• Supports Markdown or plain text\n` +
      `• You will see a confirmation preview before sending\n` +
      `• Type \`/cancel\` to abort.`;

    const markup = {
      inline_keyboard: [[{ text: "❌ Cancel", callback_data: "admin_main_menu" }]]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Confirm broadcast send
  bot.action("adm_broadcast_confirm", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    const session = botAdminSessions.get(userId);
    if (!session || session.action !== 'broadcast_confirm' || !session.broadcastText) {
      await ctx.answerCbQuery("No pending broadcast found.").catch(() => ({}));
      return;
    }

    const broadcastMsg = session.broadcastText;
    botAdminSessions.delete(userId);

    await ctx.editMessageText(`🚀 *Starting Broadcast...*\nDelivering message to all bot users in background.`, { parse_mode: "Markdown" }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));

    // Execute background broadcast safely
    (async () => {
      try {
        const users = await BotUser.find({ isBanned: { $ne: true } }).select('telegramId').lean();
        let delivered = 0;
        let failed = 0;

        for (const u of users) {
          if (!u.telegramId) continue;
          try {
            await bot.telegram.sendMessage(u.telegramId, broadcastMsg, { parse_mode: "Markdown" });
            delivered++;
          } catch {
            failed++;
          }
          // Delay to respect Telegram limits
          await new Promise(r => setTimeout(r, 35));
        }

        await bot.telegram.sendMessage(userId, `📢 *Broadcast Completed!*\n\n• Total Targets: *${users.length}*\n• Successfully Delivered: *${delivered}*\n• Failed / Blocked: *${failed}*`, {
          parse_mode: "Markdown",
          reply_markup: {
            inline_keyboard: [[{ text: "👑 Admin Panel", callback_data: "admin_main_menu" }]]
          }
        }).catch(() => {});
      } catch (err: any) {
        console.error("In-bot broadcast error:", err);
      }
    })();
  });

  bot.action("adm_vip_prompt", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'vip_custom' });
    const txt = `👑 *Grant / Revoke VIP Access*\n\nPlease send: \`<userId> [days]\`\nExample: \`8033206631 30\` (30 days)\nExample: \`8033206631 0\` (to revoke)\n\nOr use: \`/setvip <userId> 30\``;
    const markup = {
      inline_keyboard: [[{ text: "❌ Cancel", callback_data: "admin_main_menu" }]]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.action("adm_ban_prompt", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    botAdminSessions.set(userId, { action: 'ban_custom' });
    const txt = `🚫 *Ban / Unban User*\n\nPlease send the **Telegram ID** of the user to toggle ban/unban status:\n\nOr use: \`/ban <userId>\` | \`/unban <userId>\``;
    const markup = {
      inline_keyboard: [[{ text: "❌ Cancel", callback_data: "admin_main_menu" }]]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.action("adm_system_stats", async (ctx) => {
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    const [totalUsers, totalGroups, totalCommands, bannedCount, premiumCount, totalCalls] = await Promise.all([
      BotUser.countDocuments(),
      BotGroup.countDocuments(),
      Command.countDocuments(),
      BotUser.countDocuments({ isBanned: true }),
      BotUser.countDocuments({ isPremium: true }),
      Statlog.countDocuments()
    ]);

    const activeToday = await BotUser.countDocuments({
      "commandUsage.lastResetDate": new Date().toISOString().split("T")[0]
    });

    const txt = `📊 *DETAILED SYSTEM ANALYTICS* 📊\n\n` +
      `👥 *User Base:* ${totalUsers.toLocaleString()} registered\n` +
      `⚡ *Active Users Today:* ${activeToday.toLocaleString()}\n` +
      `🏰 *Bot Groups:* ${totalGroups.toLocaleString()} groups tracking\n` +
      `👑 *Paid VIP Members:* ${premiumCount.toLocaleString()}\n` +
      `🚫 *Banned Users:* ${bannedCount.toLocaleString()}\n` +
      `📈 *Lifetime Command Queries:* ${totalCalls.toLocaleString()}\n` +
      `🛠️ *Available Commands:* ${totalCommands.toLocaleString()}\n\n` +
      `✅ *Server & Bot State:* Healthy & Operational`;

    const markup = {
      inline_keyboard: [[{ text: "🔙 Back to Admin Menu", callback_data: "admin_main_menu" }]]
    };

    if (ctx.callbackQuery && ctx.callbackQuery.message) {
      await ctx.editMessageText(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    } else {
      await ctx.reply(txt, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    }
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Action: Add credits to user -> choose command
  bot.action(/^adm_add_c:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    const creditCmds = await Command.find({ isCreditBased: true });
    if (creditCmds.length === 0) {
      await ctx.answerCbQuery("No credit-based commands found in database.").catch(() => ({}));
      return;
    }

    const buttons = creditCmds.map(cmd => [
      { text: `⚡ ${cmd.command}`, callback_data: `adm_sel_cmd_add:${targetUserId}:${cmd.command}` }
    ]);
    buttons.push([{ text: "🔙 Back to Profile", callback_data: `adm_view_u:${targetUserId}` }]);

    await ctx.editMessageText(`⚡ *Select Command to ADD Credits:*\nTarget User: \`${targetUserId}\``, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: buttons }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Action: Remove credits from user -> choose command
  bot.action(/^adm_sub_c:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    const creditCmds = await Command.find({ isCreditBased: true });
    if (creditCmds.length === 0) {
      await ctx.answerCbQuery("No credit-based commands found in database.").catch(() => ({}));
      return;
    }

    const buttons = creditCmds.map(cmd => [
      { text: `⚡ ${cmd.command}`, callback_data: `adm_sel_cmd_sub:${targetUserId}:${cmd.command}` }
    ]);
    buttons.push([{ text: "🔙 Back to Profile", callback_data: `adm_view_u:${targetUserId}` }]);

    await ctx.editMessageText(`➖ *Select Command to DEDUCT Credits:*\nTarget User: \`${targetUserId}\``, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: buttons }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Action: Set daily limit override for user -> choose command
  bot.action(/^adm_lim_c:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const userId = String(ctx.from?.id);
    if (!isBotSuperAdmin(userId)) return;

    const creditCmds = await Command.find({ isCreditBased: true });
    if (creditCmds.length === 0) {
      await ctx.answerCbQuery("No credit-based commands found in database.").catch(() => ({}));
      return;
    }

    const buttons = creditCmds.map(cmd => [
      { text: `⚡ ${cmd.command}`, callback_data: `adm_sel_cmd_lim:${targetUserId}:${cmd.command}` }
    ]);
    buttons.push([{ text: "🔙 Back to Profile", callback_data: `adm_view_u:${targetUserId}` }]);

    await ctx.editMessageText(`✏️ *Select Command to Override Daily Limit:*\nTarget User: \`${targetUserId}\``, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: buttons }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Selected command to add credits
  bot.action(/^adm_sel_cmd_add:([^:]+):(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const cmdName = ctx.match[2];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    botAdminSessions.set(adminId, {
      action: 'add_credits_amount',
      targetUserId,
      targetCommand: cmdName
    });

    const txt = `➕ *Add Credits to User:*\n` +
      `• User: \`${targetUserId}\`\n` +
      `• Command: \`${cmdName}\`\n\n` +
      `👉 Please send the **number of credits** to ADD (e.g. \`50\`):\n` +
      `_(Type any positive integer and send)_`;

    await ctx.editMessageText(txt, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: [[{ text: "❌ Cancel", callback_data: `adm_view_u:${targetUserId}` }]] }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Selected command to subtract credits
  bot.action(/^adm_sel_cmd_sub:([^:]+):(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const cmdName = ctx.match[2];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    botAdminSessions.set(adminId, {
      action: 'sub_credits_amount',
      targetUserId,
      targetCommand: cmdName
    });

    const txt = `➖ *Remove Credits from User:*\n` +
      `• User: \`${targetUserId}\`\n` +
      `• Command: \`${cmdName}\`\n\n` +
      `👉 Please send the **number of credits** to REMOVE (e.g. \`20\`):\n` +
      `_(Type any positive integer and send)_`;

    await ctx.editMessageText(txt, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: [[{ text: "❌ Cancel", callback_data: `adm_view_u:${targetUserId}` }]] }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Selected command to set daily limit
  bot.action(/^adm_sel_cmd_lim:([^:]+):(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const cmdName = ctx.match[2];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    botAdminSessions.set(adminId, {
      action: 'set_credits_amount',
      targetUserId,
      targetCommand: cmdName
    });

    const txt = `✏️ *Set Daily Limit Override:*\n` +
      `• User: \`${targetUserId}\`\n` +
      `• Command: \`${cmdName}\`\n\n` +
      `👉 Please send the **Daily Limit** (e.g. \`100\`) or type \`unlimited\`:\n` +
      `_(Type limit number and send)_`;

    await ctx.editMessageText(txt, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: [[{ text: "❌ Cancel", callback_data: `adm_view_u:${targetUserId}` }]] }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Edit coins for user
  bot.action(/^adm_coin:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    botAdminSessions.set(adminId, {
      action: 'set_coins_amount',
      targetUserId
    });

    const txt = `🪙 *Edit ENC Coins Balance:*\n` +
      `• User: \`${targetUserId}\`\n\n` +
      `👉 Please send the **new ENC coin balance** (e.g. \`500\`):\n` +
      `_(Type any integer and send)_`;

    await ctx.editMessageText(txt, {
      parse_mode: "Markdown",
      reply_markup: { inline_keyboard: [[{ text: "❌ Cancel", callback_data: `adm_view_u:${targetUserId}` }]] }
    }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  // Toggle VIP directly from user card
  bot.action(/^adm_vip:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    if (user.isPremium) {
      user.isPremium = false;
      user.premiumExpiresAt = undefined;
      user.premiumTier = null;
    } else {
      user.isPremium = true;
      user.premiumExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      user.premiumTier = 'premium';
    }
    await user.save();

    const { text, markup } = await renderAdminUserProfile(user);
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    await ctx.answerCbQuery(user.isPremium ? "✅ VIP Granted (30 Days)" : "❌ VIP Revoked").catch(() => ({}));
  });

  // Toggle Ban directly from user card
  bot.action(/^adm_ban:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found.").catch(() => ({}));
      return;
    }

    user.isBanned = !user.isBanned;
    await user.save();

    const { text, markup } = await renderAdminUserProfile(user);
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    await ctx.answerCbQuery(user.isBanned ? "🚫 User Banned" : "🟢 User Unbanned").catch(() => ({}));
  });

  // View user profile card again
  bot.action(/^adm_view_u:(.+)$/, async (ctx) => {
    const targetUserId = ctx.match[1];
    const adminId = String(ctx.from?.id);
    if (!isBotSuperAdmin(adminId)) return;

    botAdminSessions.delete(adminId);
    let user = await BotUser.findOne({ telegramId: targetUserId });
    if (!user) {
      await ctx.answerCbQuery("User not found in database.").catch(() => ({}));
      return;
    }

    const { text, markup } = await renderAdminUserProfile(user);
    await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: markup }).catch(() => {});
    if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => ({}));
  });

  bot.on("text", async (ctx) => {
    try {
      const text = ctx.message.text.trim();
      const userId = String(ctx.from?.id);

      // Handle active Super Admin sessions first
      if (isBotSuperAdmin(userId) && botAdminSessions.has(userId)) {
        const session = botAdminSessions.get(userId)!;

        if (text === "/cancel" || text === "cancel") {
          botAdminSessions.delete(userId);
          await ctx.reply("❌ Admin action canceled.", {
            reply_markup: {
              inline_keyboard: [[{ text: "🛡️ Admin Panel", callback_data: "admin_main_menu" }]]
            }
          });
          return;
        }

        // Action 1: Search user
        if (session.action === 'search_user') {
          botAdminSessions.delete(userId);
          const cleanQuery = text.trim();
          let user = await resolveTargetUser(cleanQuery);

          if (!user) {
            await ctx.reply(`❌ *User Not Found:*\nNo record found for \`${cleanQuery}\`.`, {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "🔍 Search Again", callback_data: "adm_search_user" }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            });
            return;
          }

          const { text: profText, markup } = await renderAdminUserProfile(user);
          await ctx.reply(profText, { parse_mode: "Markdown", reply_markup: markup });
          return;
        }

        // Action: Add credits direct (<userId> <command> <amount>)
        if (session.action === 'add_credits_direct') {
          const parts = text.split(/\s+/);
          if (parts.length >= 3) {
            botAdminSessions.delete(userId);
            const targetInput = parts[0].trim();
            let cmd = parts[1].trim();
            if (!cmd.startsWith('/')) cmd = '/' + cmd;
            const amount = parseInt(parts[2].trim());

            if (isNaN(amount) || amount <= 0) {
              await ctx.reply("⚠️ Amount must be a positive integer.");
              return;
            }

            let user = await resolveTargetUser(targetInput);
            if (!user) {
              const cleanTid = targetInput.replace(/[^\d]/g, '');
              if (cleanTid) {
                user = await BotUser.create({ telegramId: cleanTid, firstName: "User " + cleanTid });
              } else {
                await ctx.reply(`❌ User not found for \`${targetInput}\`. Please check ID or @username.`, { parse_mode: "Markdown" });
                return;
              }
            }

            const newBal = addOrRemoveUserCredits(user, cmd, amount);
            await user.save();

            await ctx.reply(
              `✅ *Credits Added Successfully!*\n\n` +
              `• User: \`${user.telegramId}\` (${user.firstName || ''} ${user.username ? '@' + user.username : ''})\n` +
              `• Command: \`${cmd}\`\n` +
              `• Added: *+${amount}* Credits\n` +
              `• New Extra Balance: *${newBal}* Credits`,
              {
                parse_mode: "Markdown",
                reply_markup: {
                  inline_keyboard: [
                    [{ text: "👤 Inspect User Card", callback_data: `adm_view_u:${user.telegramId}` }],
                    [{ text: "⚡ Add More Credits", callback_data: "adm_add_credits_direct" }],
                    [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                  ]
                }
              }
            );
            return;
          } else if (parts.length === 2) {
            const targetInput = parts[0].trim();
            let cmd = parts[1].trim();
            if (!cmd.startsWith('/')) cmd = '/' + cmd;
            const user = await resolveTargetUser(targetInput);
            if (!user) {
              await ctx.reply(`❌ User not found for \`${targetInput}\`.`, { parse_mode: "Markdown" });
              return;
            }
            session.action = 'add_credits_amount';
            session.targetUserId = user.telegramId;
            session.targetCommand = cmd;
            await ctx.reply(`Target user: \`${user.telegramId}\` | Command: \`${cmd}\`\n\n👉 Now send the **number of credits** to ADD (e.g. \`50\`):`, { parse_mode: "Markdown" });
            return;
          } else {
            await ctx.reply("⚠️ Format: `<userId> <command> <amount>`\nExample: `8033206631 /phone 50` or `@username phone 50`\n\nOr type `/cancel` to abort.", { parse_mode: "Markdown" });
            return;
          }
        }

        // Action: Sub credits direct (<userId> <command> <amount>)
        if (session.action === 'sub_credits_direct') {
          const parts = text.split(/\s+/);
          if (parts.length >= 3) {
            botAdminSessions.delete(userId);
            const targetInput = parts[0].trim();
            let cmd = parts[1].trim();
            if (!cmd.startsWith('/')) cmd = '/' + cmd;
            const amount = parseInt(parts[2].trim());

            if (isNaN(amount) || amount <= 0) {
              await ctx.reply("⚠️ Amount must be a positive integer.");
              return;
            }

            let user = await resolveTargetUser(targetInput);
            if (!user) {
              await ctx.reply(`❌ User not found for \`${targetInput}\`.`, { parse_mode: "Markdown" });
              return;
            }

            const newBal = addOrRemoveUserCredits(user, cmd, -amount);
            await user.save();

            await ctx.reply(
              `✅ *Credits Deducted Successfully!*\n\n` +
              `• User: \`${user.telegramId}\` (${user.firstName || ''} ${user.username ? '@' + user.username : ''})\n` +
              `• Command: \`${cmd}\`\n` +
              `• Deducted: *-${amount}* Credits\n` +
              `• Remaining Balance: *${newBal}* Credits`,
              {
                parse_mode: "Markdown",
                reply_markup: {
                  inline_keyboard: [
                    [{ text: "👤 Inspect User Card", callback_data: `adm_view_u:${user.telegramId}` }],
                    [{ text: "➖ Remove More Credits", callback_data: "adm_sub_credits_direct" }],
                    [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                  ]
                }
              }
            );
            return;
          } else if (parts.length === 2) {
            const targetInput = parts[0].trim();
            let cmd = parts[1].trim();
            if (!cmd.startsWith('/')) cmd = '/' + cmd;
            const user = await resolveTargetUser(targetInput);
            if (!user) {
              await ctx.reply(`❌ User not found for \`${targetInput}\`.`, { parse_mode: "Markdown" });
              return;
            }
            session.action = 'sub_credits_amount';
            session.targetUserId = user.telegramId;
            session.targetCommand = cmd;
            await ctx.reply(`Target user: \`${user.telegramId}\` | Command: \`${cmd}\`\n\n👉 Now send the **number of credits** to REMOVE (e.g. \`20\`):`, { parse_mode: "Markdown" });
            return;
          } else {
            await ctx.reply("⚠️ Format: `<userId> <command> <amount>`\nExample: `8033206631 /phone 20` or `@username phone 20`\n\nOr type `/cancel` to abort.", { parse_mode: "Markdown" });
            return;
          }
        }

        // Action: Edit Coins prompt
        if (session.action === 'set_coins_prompt') {
          const parts = text.split(/\s+/);
          if (parts.length >= 2) {
            botAdminSessions.delete(userId);
            const targetInput = parts[0].trim();
            const valStr = parts[1].trim();
            let user = await resolveTargetUser(targetInput);
            if (!user) {
              const cleanTid = targetInput.replace(/[^\d]/g, '');
              if (cleanTid) {
                user = await BotUser.create({ telegramId: cleanTid, firstName: "User " + cleanTid });
              } else {
                await ctx.reply(`❌ User not found for \`${targetInput}\`.`, { parse_mode: "Markdown" });
                return;
              }
            }

            if (valStr.startsWith('+')) {
              const add = parseInt(valStr.slice(1));
              user.encCoins = Math.max(0, (user.encCoins || 0) + (isNaN(add) ? 0 : add));
            } else if (valStr.startsWith('-')) {
              const sub = parseInt(valStr.slice(1));
              user.encCoins = Math.max(0, (user.encCoins || 0) - (isNaN(sub) ? 0 : sub));
            } else {
              const setVal = parseInt(valStr);
              user.encCoins = Math.max(0, isNaN(setVal) ? 0 : setVal);
            }
            await user.save();

            await ctx.reply(
              `✅ *ENC Coins Balance Updated!*\n\n` +
              `• User: \`${user.telegramId}\` (${user.firstName || ''} ${user.username ? '@' + user.username : ''})\n` +
              `• New Balance: *${user.encCoins}* Coins`,
              {
                parse_mode: "Markdown",
                reply_markup: {
                  inline_keyboard: [
                    [{ text: "👤 Inspect User Card", callback_data: `adm_view_u:${user.telegramId}` }],
                    [{ text: "🪙 Edit More Coins", callback_data: "adm_coins_prompt" }],
                    [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                  ]
                }
              }
            );
            return;
          }
          await ctx.reply("⚠️ Format: `<userId> <amount>` or `<userId> +<amount>` or `<userId> -<amount>`\nExample: `8033206631 500`\nExample: `@username +100`", { parse_mode: "Markdown" });
          return;
        }

        // Action: Broadcast message input
        if (session.action === 'broadcast_prompt') {
          session.action = 'broadcast_confirm';
          session.broadcastText = text;
          const previewText = `📢 *BROADCAST MESSAGE PREVIEW:*\n\n---\n${text}\n---\n\n⚠️ *Are you sure you want to broadcast this message to ALL bot users?*`;
          await ctx.reply(previewText, {
            parse_mode: "Markdown",
            reply_markup: {
              inline_keyboard: [
                [{ text: "🚀 Confirm & Send to All Users", callback_data: "adm_broadcast_confirm" }],
                [{ text: "❌ Cancel", callback_data: "admin_main_menu" }]
              ]
            }
          });
          return;
        }

        // Action 2: Add credits amount
        if (session.action === 'add_credits_amount' && session.targetUserId && session.targetCommand) {
          botAdminSessions.delete(userId);
          const amount = parseInt(text.replace(/\D/g, ''));
          if (isNaN(amount) || amount <= 0) {
            await ctx.reply("⚠️ Invalid credits amount. Operation aborted.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: session.targetUserId });
          if (!user) {
            user = await BotUser.create({ telegramId: session.targetUserId, firstName: "User " + session.targetUserId });
          }

          const newBal = addOrRemoveUserCredits(user, session.targetCommand, amount);
          await user.save();

          await ctx.reply(
            `✅ *Credits Added Successfully!*\n\n` +
            `• User ID: \`${session.targetUserId}\`\n` +
            `• Command: \`${session.targetCommand}\`\n` +
            `• Added: *+${amount}* Credits\n` +
            `• New Additional Balance: *${newBal}* Credits`,
            {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "👤 Inspect User Profile", callback_data: `adm_view_u:${session.targetUserId}` }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            }
          );
          return;
        }

        // Action 3: Subtract credits amount
        if (session.action === 'sub_credits_amount' && session.targetUserId && session.targetCommand) {
          botAdminSessions.delete(userId);
          const amount = parseInt(text.replace(/\D/g, ''));
          if (isNaN(amount) || amount <= 0) {
            await ctx.reply("⚠️ Invalid credits amount. Operation aborted.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: session.targetUserId });
          if (!user) {
            await ctx.reply("❌ User not found in database.");
            return;
          }

          const newBal = addOrRemoveUserCredits(user, session.targetCommand, -amount);
          await user.save();

          await ctx.reply(
            `✅ *Credits Deducted Successfully!*\n\n` +
            `• User ID: \`${session.targetUserId}\`\n` +
            `• Command: \`${session.targetCommand}\`\n` +
            `• Deducted: *-${amount}* Credits\n` +
            `• New Balance: *${newBal}* Credits`,
            {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "👤 Inspect User Profile", callback_data: `adm_view_u:${session.targetUserId}` }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            }
          );
          return;
        }

        // Action 4: Set daily limit amount
        if (session.action === 'set_credits_amount' && session.targetUserId && session.targetCommand) {
          botAdminSessions.delete(userId);
          const isUnlim = text.toLowerCase().includes("unlim");
          const limit = isUnlim ? 0 : parseInt(text.replace(/\D/g, ''));

          if (!isUnlim && isNaN(limit)) {
            await ctx.reply("⚠️ Invalid limit amount. Operation aborted.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: session.targetUserId });
          if (!user) {
            user = await BotUser.create({ telegramId: session.targetUserId, firstName: "User " + session.targetUserId });
          }

          setUserDailyLimit(user, session.targetCommand, isUnlim ? 1000000 : limit, isUnlim);
          await user.save();

          await ctx.reply(
            `✅ *Daily Limit Override Updated!*\n\n` +
            `• User ID: \`${session.targetUserId}\`\n` +
            `• Command: \`${session.targetCommand}\`\n` +
            `• Daily Limit: *${isUnlim ? "Unlimited" : limit}*`,
            {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "👤 Inspect User Profile", callback_data: `adm_view_u:${session.targetUserId}` }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            }
          );
          return;
        }

        // Action 5: Set coins amount
        if (session.action === 'set_coins_amount' && session.targetUserId) {
          botAdminSessions.delete(userId);
          const coins = parseInt(text.replace(/[^\d-]/g, ''));
          if (isNaN(coins)) {
            await ctx.reply("⚠️ Invalid coins value. Operation aborted.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: session.targetUserId });
          if (!user) {
            user = await BotUser.create({ telegramId: session.targetUserId, firstName: "User " + session.targetUserId });
          }

          user.encCoins = Math.max(0, coins);
          await user.save();

          await ctx.reply(
            `✅ *ENC Coins Updated!*\n\n` +
            `• User ID: \`${session.targetUserId}\`\n` +
            `• New Balance: *${user.encCoins}* Coins`,
            {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "👤 Inspect User Profile", callback_data: `adm_view_u:${session.targetUserId}` }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            }
          );
          return;
        }

        // Action 6: Custom add credits line `<userId> <command> <amount>`
        if (session.action === 'add_credits_custom') {
          botAdminSessions.delete(userId);
          const parts = text.split(/\s+/);
          if (parts.length >= 3) {
            const targetId = parts[0].trim();
            const cmd = parts[1].trim();
            const amount = parseInt(parts[2].trim());

            if (targetId && cmd && !isNaN(amount)) {
              let user = await BotUser.findOne({ telegramId: targetId });
              if (!user) {
                user = await BotUser.create({ telegramId: targetId, firstName: "User " + targetId });
              }

              const newBal = addOrRemoveUserCredits(user, cmd, amount);
              await user.save();

              await ctx.reply(
                `✅ *Credits Modified Successfully!*\n\n` +
                `• User ID: \`${targetId}\`\n` +
                `• Command: \`${cmd}\`\n` +
                `• Change: *${amount >= 0 ? '+' : ''}${amount}*\n` +
                `• New Additional Balance: *${newBal}* Credits`,
                {
                  parse_mode: "Markdown",
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: "👤 View User Card", callback_data: `adm_view_u:${targetId}` }],
                      [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                    ]
                  }
                }
              );
              return;
            }
          }
          await ctx.reply("⚠️ Format incorrect. Expected: `<userId> <command> <amount>`\nExample: `8033206631 /phone 50`", { parse_mode: "Markdown" });
          return;
        }

        // Action 7: Custom coins `<userId> <amount>`
        if (session.action === 'set_coins_custom') {
          botAdminSessions.delete(userId);
          const parts = text.split(/\s+/);
          if (parts.length >= 2) {
            const targetId = parts[0].trim();
            const coins = parseInt(parts[1].trim());

            if (targetId && !isNaN(coins)) {
              let user = await BotUser.findOne({ telegramId: targetId });
              if (!user) {
                user = await BotUser.create({ telegramId: targetId, firstName: "User " + targetId });
              }

              user.encCoins = Math.max(0, coins);
              await user.save();

              await ctx.reply(`✅ *ENC Coins Set:* User \`${targetId}\` now has *${user.encCoins}* coins!`, {
                parse_mode: "Markdown",
                reply_markup: {
                  inline_keyboard: [
                    [{ text: "👤 View User Card", callback_data: `adm_view_u:${targetId}` }],
                    [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                  ]
                }
              });
              return;
            }
          }
          await ctx.reply("⚠️ Format incorrect. Expected: `<userId> <coins>`\nExample: `8033206631 500`", { parse_mode: "Markdown" });
          return;
        }

        // Action 8: Custom VIP `<userId> [days]`
        if (session.action === 'vip_custom') {
          botAdminSessions.delete(userId);
          const parts = text.split(/\s+/);
          if (parts.length >= 1) {
            const targetId = parts[0].trim();
            const days = parts[1] ? parseInt(parts[1].trim()) : 30;

            let user = await BotUser.findOne({ telegramId: targetId });
            if (!user) {
              user = await BotUser.create({ telegramId: targetId, firstName: "User " + targetId });
            }

            if (days <= 0) {
              user.isPremium = false;
              user.premiumExpiresAt = undefined;
              user.premiumTier = null;
              await user.save();
              await ctx.reply(`❌ *VIP Revoked:* User \`${targetId}\` is now standard user.`, { parse_mode: "Markdown" });
            } else {
              user.isPremium = true;
              user.premiumExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
              user.premiumTier = 'premium';
              await user.save();
              await ctx.reply(`👑 *VIP Granted:* User \`${targetId}\` has VIP access for *${days}* days!`, { parse_mode: "Markdown" });
            }
            return;
          }
        }

        // Action 9: Custom ban `<userId>`
        if (session.action === 'ban_custom') {
          botAdminSessions.delete(userId);
          const targetId = text.trim();
          let user = await BotUser.findOne({ telegramId: targetId });
          if (!user) {
            user = await BotUser.create({ telegramId: targetId, firstName: "User " + targetId, isBanned: true });
          } else {
            user.isBanned = !user.isBanned;
            await user.save();
          }

          await ctx.reply(user.isBanned ? `🚫 *User ${targetId} Banned.*` : `🟢 *User ${targetId} Unbanned.*`, { parse_mode: "Markdown" });
          return;
        }
      }

      // Check active checkout/payment state (Super Subscription FamPay flow)
      const userState = botShopStates.get(userId);
      if (userState && userState.state === 'awaiting_utr') {
        if (text.startsWith("/")) {
          if (text === "/shop" || text === "/start" || text === "/cancel" || text === "/balance") {
            botShopStates.delete(userId);
            if (text === "/cancel") {
              await ctx.reply("❌ Checkout canceled.");
              return;
            }
          } else {
            await ctx.reply("⚠️ You have a pending Super Subscription checkout. Please send your payment UTR / FamPay Transaction ID or cancel it using /cancel.");
            return;
          }
        } else {
          await handleUtrVerificationInput(ctx, userId, text);
          return;
        }
      }

      if (!text.startsWith("/")) return;

      const maintenanceSetting = await Setting.findOne({ key: 'botMaintenanceMode' });
      if (maintenanceSetting && maintenanceSetting.value === true) {
        await ctx.reply("🤖 The bot is currently under maintenance. This service is suspended temporarily!");
        return;
      }

      const parts = text.split(" ");
      let userCommand = parts[0];
      if (userCommand.includes("@")) {
        userCommand = userCommand.split("@")[0];
      }

      const param = parts.slice(1).join(" ");
      const replyOptions: any = {
        parse_mode: "Markdown",
        reply_parameters: { message_id: ctx.message.message_id },
      };

      if (userCommand === "/start") {
        const isGroup =
          ctx.chat.type === "group" || ctx.chat.type === "supergroup";
        if (!isGroup) {
          if (param && param.startsWith("supersub")) {
            return showSuperSubCheckout(ctx);
          }

          if (param && param.startsWith("earn")) {
            const appUrl = getAppUrl();
            const earnUrl = `${appUrl}/rewards?userid=${ctx.from?.id || ""}`;

            await ctx.reply(
              "🎁 *Earn Free Credits* 🎁\n\nClick the button below to open the Rewards WebApp and start earning coins by watching ads!",
              {
                ...replyOptions,
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: "💸 Open Rewards WebApp",
                        web_app: { url: earnUrl },
                        style: "success",
                      } as any,
                    ],
                  ],
                },
              },
            );
            return;
          }

          if (param && (param.startsWith("balance") || param.startsWith("deposit") || param.startsWith("wallet"))) {
            return showBalanceMenu(ctx);
          }

          if (param && param.startsWith("shop")) {
            return showBotShopMenu(ctx);
          }

          if (param && param.startsWith("mirrors")) {
            const appUrl = getAppUrl();
            const mirrorsUrl = `${appUrl}/mirrors?userid=${ctx.from?.id || ""}`;

            await ctx.reply(
              "🤖 *Make Your Own Mirrored Bot* 🤖\n\nClick the button below to open the Mirror manager and create/manage your own clones of this bot!",
              {
                ...replyOptions,
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: "🤖 Open Mirror WebApp",
                        web_app: { url: mirrorsUrl },
                        style: "success",
                      } as any,
                    ],
                  ],
                },
              },
            );
            return;
          }

          if (param && param.startsWith("more")) {
            return showMoreOptionsMenu(ctx);
          }

          await showStartMenu(ctx, replyOptions);
          return;
        } else {
          const commands = await Command.find({});
          let txt = "⚡️ *ENCORE XOSINT - Available Commands* ⚡\n\n";
          for (const c of commands) {
            txt += `• \`${c.command}\` - ${c.description || "No description"}\n`;
          }
          await ctx.reply(txt, replyOptions);
        }
        return;
      }

      if (userCommand === "/shop") {
        return showBotShopMenu(ctx);
      }

      if (userCommand === "/balance" || userCommand === "/wallet" || userCommand === "/deposit" || userCommand === "/topup") {
        return showBalanceMenu(ctx);
      }

      if (userCommand === "/supersub") {
        return showSuperSubCheckout(ctx);
      }

      if (userCommand === "/profile") {
        return showProfile(ctx);
      }

      if (userCommand === "/help") {
        return showHelp(ctx);
      }

      // ===============================================
      // SUPER ADMIN COMMAND ROUTERS (Ayush & Arush)
      // ===============================================
      if (isBotSuperAdmin(ctx.from?.id)) {
        const normCmd = userCommand.toLowerCase();
        const normFullText = text.toLowerCase();
        if (
          normCmd === "/admin" ||
          normCmd === "/panel" ||
          normCmd === "/adminpanel" ||
          normFullText === "admin" ||
          normFullText === "panel" ||
          normFullText === "admin panel" ||
          normFullText === "👑 admin panel" ||
          normFullText === "🛡️ admin panel"
        ) {
          return showAdminMainMenu(ctx);
        }

        // Search user command: /user <id or username>
        if (userCommand === "/user" || userCommand === "/searchuser") {
          const target = param.trim();
          if (!target) {
            await ctx.reply("⚠️ *Usage:* `/user <telegramId or @username>`\nExample: `/user 8033206631`", { parse_mode: "Markdown" });
            return;
          }

          let user = await resolveTargetUser(target);

          if (!user) {
            await ctx.reply(`❌ User not found for query: \`${target}\``, { parse_mode: "Markdown" });
            return;
          }

          const { text: profText, markup } = await renderAdminUserProfile(user);
          await ctx.reply(profText, { parse_mode: "Markdown", reply_markup: markup });
          return;
        }

        // Add credits command: /addcredits <targetId> <command> <amount>
        if (userCommand === "/addcredits") {
          const parts = param.trim().split(/\s+/);
          if (parts.length < 3) {
            await ctx.reply("⚠️ *Usage:* `/addcredits <userId> <command> <amount>`\nExample: `/addcredits 8033206631 /phone 50`", { parse_mode: "Markdown" });
            return;
          }
          const [tId, cmd, amtStr] = parts;
          const amount = parseInt(amtStr);
          if (isNaN(amount) || amount <= 0) {
            await ctx.reply("⚠️ Amount must be a positive integer.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: tId });
          if (!user) {
            user = await BotUser.create({ telegramId: tId, firstName: "User " + tId });
          }

          const newBal = addOrRemoveUserCredits(user, cmd, amount);
          await user.save();

          await ctx.reply(
            `✅ *Credits Added Successfully!*\n\n` +
            `• User ID: \`${tId}\`\n` +
            `• Command: \`${cmd}\`\n` +
            `• Added: *+${amount}* Credits\n` +
            `• Total Additional Balance: *${newBal}* Credits`,
            {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "👤 Inspect User Card", callback_data: `adm_view_u:${tId}` }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            }
          );
          return;
        }

        // Remove credits command: /removecredits <targetId> <command> <amount>
        if (userCommand === "/removecredits") {
          const parts = param.trim().split(/\s+/);
          if (parts.length < 3) {
            await ctx.reply("⚠️ *Usage:* `/removecredits <userId> <command> <amount>`\nExample: `/removecredits 8033206631 /phone 10`", { parse_mode: "Markdown" });
            return;
          }
          const [tId, cmd, amtStr] = parts;
          const amount = parseInt(amtStr);
          if (isNaN(amount) || amount <= 0) {
            await ctx.reply("⚠️ Amount must be a positive integer.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: tId });
          if (!user) {
            await ctx.reply("❌ User not found in database.");
            return;
          }

          const newBal = addOrRemoveUserCredits(user, cmd, -amount);
          await user.save();

          await ctx.reply(
            `✅ *Credits Removed Successfully!*\n\n` +
            `• User ID: \`${tId}\`\n` +
            `• Command: \`${cmd}\`\n` +
            `• Deducted: *-${amount}* Credits\n` +
            `• Remaining Balance: *${newBal}* Credits`,
            {
              parse_mode: "Markdown",
              reply_markup: {
                inline_keyboard: [
                  [{ text: "👤 Inspect User Card", callback_data: `adm_view_u:${tId}` }],
                  [{ text: "🔙 Admin Menu", callback_data: "admin_main_menu" }]
                ]
              }
            }
          );
          return;
        }

        // Set daily limit command: /setcredits <targetId> <command> <limit>
        if (userCommand === "/setcredits") {
          const parts = param.trim().split(/\s+/);
          if (parts.length < 3) {
            await ctx.reply("⚠️ *Usage:* `/setcredits <userId> <command> <limit>`\nExample: `/setcredits 8033206631 /phone 100` (or `unlimited`)", { parse_mode: "Markdown" });
            return;
          }
          const [tId, cmd, limStr] = parts;
          const isUnlim = limStr.toLowerCase().includes("unlim");
          const limit = isUnlim ? 0 : parseInt(limStr);

          if (!isUnlim && isNaN(limit)) {
            await ctx.reply("⚠️ Limit must be a valid number or 'unlimited'.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: tId });
          if (!user) {
            user = await BotUser.create({ telegramId: tId, firstName: "User " + tId });
          }

          setUserDailyLimit(user, cmd, isUnlim ? 1000000 : limit, isUnlim);
          await user.save();

          await ctx.reply(`✅ *Daily Limit Set:* User \`${tId}\` can now use \`${cmd}\` up to *${isUnlim ? "Unlimited" : limit}* times per day.`, { parse_mode: "Markdown" });
          return;
        }

        // Set coins command: /setcoins <targetId> <amount>
        if (userCommand === "/setcoins") {
          const parts = param.trim().split(/\s+/);
          if (parts.length < 2) {
            await ctx.reply("⚠️ *Usage:* `/setcoins <userId> <amount>`\nExample: `/setcoins 8033206631 500`", { parse_mode: "Markdown" });
            return;
          }
          const [tId, coinsStr] = parts;
          const coins = parseInt(coinsStr);
          if (isNaN(coins)) {
            await ctx.reply("⚠️ Coins must be a valid number.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: tId });
          if (!user) {
            user = await BotUser.create({ telegramId: tId, firstName: "User " + tId });
          }

          user.encCoins = Math.max(0, coins);
          await user.save();

          await ctx.reply(`✅ *ENC Coins Updated:* User \`${tId}\` balance is now *${user.encCoins}* coins.`, { parse_mode: "Markdown" });
          return;
        }

        // Add coins command: /addcoins <targetId> <amount>
        if (userCommand === "/addcoins") {
          const parts = param.trim().split(/\s+/);
          if (parts.length < 2) {
            await ctx.reply("⚠️ *Usage:* `/addcoins <userId> <amount>`\nExample: `/addcoins 8033206631 100`", { parse_mode: "Markdown" });
            return;
          }
          const [tId, coinsStr] = parts;
          const coins = parseInt(coinsStr);
          if (isNaN(coins) || coins <= 0) {
            await ctx.reply("⚠️ Coins amount must be a positive number.");
            return;
          }

          let user = await BotUser.findOne({ telegramId: tId });
          if (!user) {
            user = await BotUser.create({ telegramId: tId, firstName: "User " + tId });
          }

          user.encCoins = (user.encCoins || 0) + coins;
          await user.save();

          await ctx.reply(`✅ *Coins Added:* User \`${tId}\` received *+${coins}* ENC coins. New total: *${user.encCoins}* coins.`, { parse_mode: "Markdown" });
          return;
        }

        // Set VIP command: /setvip <targetId> [days]
        if (userCommand === "/setvip" || userCommand === "/grantvip") {
          const parts = param.trim().split(/\s+/);
          if (!parts[0]) {
            await ctx.reply("⚠️ *Usage:* `/setvip <userId> [days]`\nExample: `/setvip 8033206631 30`", { parse_mode: "Markdown" });
            return;
          }
          const tId = parts[0];
          const days = parts[1] ? parseInt(parts[1]) : 30;

          let user = await BotUser.findOne({ telegramId: tId });
          if (!user) {
            user = await BotUser.create({ telegramId: tId, firstName: "User " + tId });
          }

          user.isPremium = true;
          user.premiumExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
          user.premiumTier = 'premium';
          await user.save();

          await ctx.reply(`👑 *VIP Membership Granted:* User \`${tId}\` has been upgraded to VIP for *${days}* days!`, { parse_mode: "Markdown" });
          return;
        }

        // Remove VIP command: /removevip <targetId>
        if (userCommand === "/removevip") {
          const tId = param.trim();
          if (!tId) {
            await ctx.reply("⚠️ *Usage:* `/removevip <userId>`", { parse_mode: "Markdown" });
            return;
          }

          let user = await BotUser.findOne({ telegramId: tId });
          if (user) {
            user.isPremium = false;
            user.premiumExpiresAt = undefined;
            user.premiumTier = null;
            await user.save();
          }

          await ctx.reply(`❌ *VIP Access Revoked:* User \`${tId}\` reverted to free tier.`, { parse_mode: "Markdown" });
          return;
        }
      }

      // Legacy/standard Admin Commands
      if (userCommand.startsWith("/")) {
        const userDoc = await BotUser.findOne({
          telegramId: String(ctx.from?.id),
        });
        if (userDoc?.isAdmin) {
          if (userCommand === "/setdaily") {
            const limit = parseInt(param);
            if (!isNaN(limit)) {
              await BotGroup.findOneAndUpdate(
                { telegramId: String(ctx.chat.id) },
                { dailyLimit: limit, dailyUsed: 0 },
              );
              await ctx.reply(
                `✅ *Limit Updated* to ${limit} daily searches for this group.`,
              );
            }
            return;
          }
          if (userCommand === "/ban") {
            await BotUser.findOneAndUpdate(
              { telegramId: param },
              { isBanned: true },
            );
            await ctx.reply(`🚫 *User ${param} has been banned.*`);
            return;
          }
          if (userCommand === "/gban") {
            let gId = param.replace("@", "");
            await BotGroup.findOneAndUpdate(
              { telegramId: gId },
              { isBanned: true },
            );
            await ctx.reply(`🚫 *Group ${gId} has been banned.*`);
            return;
          }
          if (userCommand === "/grantpaid") {
            await BotUser.findOneAndUpdate(
              { telegramId: param },
              { isPremium: true },
            );
            await ctx.reply(`💎 *User ${param} granted full premium access.*`);
            return;
          }
          if (userCommand === "/panel") {
            if (ctx.chat.type !== "private") return;
            const userCount = await BotUser.countDocuments();
            const groupCount = await BotGroup.countDocuments();
            const totalInt = await BotUser.aggregate([
              { $group: { _id: null, total: { $sum: "$interactions" } } },
            ]);
            await ctx.reply(
              `📊 *Bot Admin Panel*\n\n👥 *Total Users:* ${userCount}\n🏢 *Total Groups:* ${groupCount}\n📈 *Global Interactions:* ${totalInt[0]?.total || 0}`,
              replyOptions,
            );
            return;
          }
          if (userCommand === "/addchannel") {
            const channelId = param.replace("@", "");
            if (!channelId) {
              await ctx.reply(
                "⚠️ Please provide a channel ID/username: `/addchannel @channelname`",
              );
              return;
            }
            let setting = await Setting.findOne({ key: "forceChannels" });
            let channels = setting?.value || [];
            if (!channels.includes(channelId)) {
              channels.push(channelId);
              await Setting.findOneAndUpdate(
                { key: "forceChannels" },
                { value: channels },
                { upsert: true },
              );
              await ctx.reply(
                `✅ *${channelId}* added to force subscription channels.`,
              );
            } else {
              await ctx.reply(`⚠️ *${channelId}* is already in the list.`);
            }
            return;
          }
          if (userCommand === "/removechannel") {
            const channelId = param.replace("@", "");
            let setting = await Setting.findOne({ key: "forceChannels" });
            let channels = setting?.value || [];
            if (channels.includes(channelId)) {
              channels = channels.filter((c: string) => c !== channelId);
              await Setting.findOneAndUpdate(
                { key: "forceChannels" },
                { value: channels },
              );
              await ctx.reply(
                `✅ *${channelId}* removed from force subscription channels.`,
              );
            } else {
              await ctx.reply(`⚠️ *${channelId}* not found in the list.`);
            }
            return;
          }
        }
      }

      try {
        console.log(`[Bot Text Handler] Database Lookup: Fetching Command definition for command: "${userCommand}"`);
        let cmdDef;
        try {
          cmdDef = await Command.findOne({ command: userCommand });
        } catch (dbErr: any) {
          console.error(`[Bot DB Error] Database lookup failed for Command: "${userCommand}":`, dbErr);
          throw dbErr;
        }

        if (!cmdDef) {
          console.log(`[Bot Text Handler] Logic block: command "${userCommand}" has NO entry/definition in the DB. Ignoring.`);
          return;
        }

        if (cmdDef.isMaintenance === true) {
          await ctx.reply(`⚠️ The command \`${cmdDef.command}\` is currently under maintenance. No credits will be deducted!`, replyOptions);
          return;
        }

        console.log(`[Bot Text Handler] Found registered Command: "${cmdDef.command}" (isApi: ${cmdDef.isApi}, isCreditBased: ${cmdDef.isCreditBased})`);

        const isGroup =
          ctx.chat.type === "group" || ctx.chat.type === "supergroup";

        console.log(`[Bot Text Handler] Database Lookup: Fetching BotUser record for telegramId=${ctx.from?.id}`);
        let userDoc;
        try {
          userDoc = await BotUser.findOne({
            telegramId: String(ctx.from?.id),
          });
        } catch (dbErr: any) {
          console.error(`[Bot DB Error] Database lookup failed for BotUser (telegramId=${ctx.from?.id}):`, dbErr);
          throw dbErr;
        }

        if (userDoc) {
          console.log(`[Bot Text Handler] Found User profile: @${userDoc.username || ''} (${userDoc.telegramId}) | Admin: ${userDoc.isAdmin} | Premium: ${userDoc.isPremium} | Coins: ${userDoc.encCoins}`);
          
          // Self-healing subscription expiry check
          if ((userDoc.isPremium || userDoc.isSuperSubscriber) && (userDoc.superSubExpiresAt || userDoc.premiumExpiresAt)) {
            const expTime = new Date(userDoc.superSubExpiresAt || userDoc.premiumExpiresAt).getTime();
            if (expTime < Date.now()) {
              userDoc.isPremium = false;
              userDoc.isSuperSubscriber = false;
              userDoc.premiumTier = null;
              await userDoc.save();
              console.log(`[Bot Text Handler] Subscription expired for user ID ${userDoc.telegramId}`);
            }
          }
        } else {
          console.log(`[Bot Text Handler] User profile does not exist in DB for telegramId=${ctx.from?.id}`);
        }

        // Fix markdown syntax for user mention under Markdown V1
        const callerName = ctx.from?.first_name || ctx.from?.username || "User";
        // Just strip brackets that would break the Markdown link syntax instead of hard escaping
        const safeCallerName = callerName
          .replace(/\[/g, "(")
          .replace(/\]/g, ")")
          .replace(/[*_`]/g, "");
        const userMention = `[${safeCallerName}](tg://user?id=${ctx.from?.id})`;

        // Requirement 1: If in group, verify they started the bot previously
        if (isGroup && (!userDoc || !userDoc.hasStartedBot)) {
          console.log(`[Bot Text Handler] Logic block rejection (Requirement 1): User ID ${ctx.from?.id} has not started the bot previously in private chat. Prompting start in Group ID ${ctx.chat.id}`);
          await ctx.reply(
            `⚠️ *Action Required* for ${userMention}\n\nYou must start me in private chat first before using my commands in groups!`,
            {
              ...replyOptions,
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: "🚀 Start Bot Now",
                      url: `https://t.me/${ctx.botInfo.username}?start=group_redirect`,
                      style: "danger",
                    } as any,
                  ],
                ],
              },
            },
          );
          return;
        }

        // Requirement 2: Paid / Premium-only commands unlocked for Premium / Super Subscribers & Admins
        if (cmdDef.isPremium) {
          const isAllowedPaid = userDoc && (userDoc.isAdmin || userDoc.isPremium || isActiveSuperSubscriber(userDoc));
          if (!isAllowedPaid) {
            const appUrl = getAppUrl();
            const shopUrl = `${appUrl}/shop?userid=${ctx.from?.id || ""}`;
            await ctx.reply(
              `💎 *Paid Command Locked*\n\nSorry ${userMention}, \`${userCommand}\` is a locked feature available only to *Premium / Super Subscribers* and *Admins*!`,
              {
                ...replyOptions,
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: "👑 Upgrade in Shop",
                        web_app: { url: shopUrl },
                        style: "success",
                      } as any,
                    ],
                  ],
                },
              },
            );
            return;
          }
        }

        // Requirement 3: API commands in private chat are restricted to Premium and Admin.
        if (!isGroup && cmdDef.isApi) {
          const isAllowed = userDoc && (userDoc.isAdmin || userDoc.isPremium || isActiveSuperSubscriber(userDoc));
          if (!isAllowed) {
            console.log(`[Bot Text Handler] Logic block rejection (Requirement 3): Non-premium user ID ${ctx.from?.id} requested API command "${userCommand}" in private chat.`);
            
            const appUrl = getAppUrl();
            const shopUrl = `${appUrl}/shop?userid=${ctx.from?.id || ""}`;

            await ctx.reply(
              `⚠️ *Premium Benefit Required*\n\nSorry ${userMention}, API commands inside private chat are restricted to *Premium subscribers* or *Admins*.\n\nSubscribe for ₹80/month to unlock private chat access and other exclusive benefits!`,
              {
                ...replyOptions,
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: "👑 Upgrade to Premium",
                        web_app: { url: shopUrl },
                        style: "success",
                      } as any,
                    ],
                    [
                      {
                        text: "↗️ Join Group (Free)",
                        url: "https://t.me/encorexg",
                        style: "primary",
                      } as any,
                    ],
                  ],
                },
              },
            );
            return;
          }
        }

        // Requirement 4: Credit Based Limit
        let shouldIncrementCredit = false;
        if (cmdDef.isCreditBased && (!userDoc || !userDoc.isAdmin)) {
          console.log(`[Bot Text Handler] Inspecting command credits for Command: "${userCommand}", User ID: ${ctx.from?.id}`);
          const today = new Date().toISOString().split("T")[0];

          let override = userDoc?.commandCredits?.find(
            (c: any) => c.command === userCommand,
          );
          let usage = userDoc?.commandUsage?.find(
            (u: any) => u.command === userCommand,
          );

          let usedToday =
            usage && usage.lastResetDate === today ? usage.used : 0;
          let limit = getEffectiveCommandDailyLimit(
            userDoc,
            cmdDef.defaultDailyCredits,
            override?.dailyLimit,
          );

          let isUserPremium = userDoc?.isPremium || isActiveSuperSubscriber(userDoc);
          if (isUserPremium && (userDoc.superSubExpiresAt || userDoc.premiumExpiresAt) && new Date(userDoc.superSubExpiresAt || userDoc.premiumExpiresAt).getTime() < Date.now()) {
            isUserPremium = false;
          }

          let isUnlimited = override ? override.isUnlimited : false;

          console.log(`[Bot Text Handler] Credit constraints inside code details: isUnlimited=${isUnlimited} | limit=${limit} | usedToday=${usedToday}`);

          if (!isUnlimited && usedToday >= limit) {
            console.log(`[Bot Text Handler] Daily limit reached or exceeded: usedToday=${usedToday} >= limit=${limit}. Testing fallbacks or alternative credits.`);
            
            // Try Common Credits
            const commonCredits = userDoc?.commonCredits
              ? userDoc.commonCredits.get(userCommand) || 0
              : 0;
            
            console.log(`[Bot Text Handler] User's common credits balance for "${userCommand}": ${commonCredits}`);

            if (commonCredits > 0) {
              console.log(`[Bot Text Handler] Common credit available. Deducting 1 from common credits balance.`);
              userDoc.commonCredits.set(userCommand, commonCredits - 1);
              try {
                await userDoc.save();
              } catch (saveErr) {
                console.error(`[Bot DB Error] Failed saving updated common credits for user ${ctx.from?.id}:`, saveErr);
                throw saveErr;
              }

              // Notify User
              try {
                const botInstance = getBot();
                if (botInstance) {
                  await botInstance.telegram.sendMessage(
                    String(ctx.from.id),
                    `⚠️ *Common Credit Used*\n\nYou have used 1 out of total available common credits for "${userCommand}", now you have left "${commonCredits - 1}" Credits.`,
                  );
                }
              } catch (e) {
                console.error(
                  "Failed to send private DM about common credit usage",
                  e,
                );
              }
              // Allow execution by not returning
            } else {
              console.log(`[Bot Text Handler] Logic block rejection (Requirement 4): User ID ${ctx.from?.id} has no remaining credits for "${userCommand}". Daily Used: ${usedToday}/${limit}, Common credits: ${commonCredits}. Sending limit notice block.`);
              let buyUrl = cmdDef.buyCreditsUrl || "https://t.me/modifucker";
              if (cmdDef.isCreditBased && cmdDef.isForSale) {
                const botUsername = ctx.botInfo?.username || "bot";
                buyUrl = `https://t.me/${botUsername}?start=shop`;
              }

              // Dynamic webapp URL configuration
              const appUrl = getAppUrl();
              const earnUrl = `${appUrl}/rewards?userid=${ctx.from?.id || ""}`;

              const limitText = `⚠️ *Daily Limit Reached*\n\nSorry ${userMention}, you have used all your daily credits (${limit}/${limit}) and common credits for this command. Please wait for tomorrow or increase your credits.`;
              const inlineKeyboard = [
                [{ text: "💎 Buy Paid Credits", url: buyUrl, style: "success" } as any],
                [
                  {
                    text: "EARN FREE CREDITS",
                    url: `https://t.me/${ctx.botInfo?.username || "bot"}?start=earn`,
                    style: "danger",
                  } as any,
                ],
              ];

              try {
                await ctx.reply(limitText, {
                  ...replyOptions,
                  reply_markup: {
                    inline_keyboard: inlineKeyboard,
                  },
                });
              } catch (errKey) {
                console.warn(
                  "Daily Limit message failed with full reply options, trying fallback...",
                  errKey,
                );
                try {
                  await ctx.reply(limitText, {
                    parse_mode: "Markdown",
                    reply_markup: {
                      inline_keyboard: inlineKeyboard,
                    },
                  });
                } catch (errKey2) {
                  console.warn(
                    "Daily Limit message failed with Markdown, trying plain text fallback...",
                    errKey2,
                  );
                  const plainLimitText = `⚠️ Daily Limit Reached\n\nSorry, you have used all your daily credits (${limit}/${limit}) and common credits for this command. Please wait for tomorrow or increase your credits.`;
                  await ctx.reply(plainLimitText, {
                    reply_markup: {
                      inline_keyboard: inlineKeyboard,
                    },
                  }).catch((errLast) =>
                    console.error(
                      "Ultimate daily limit display failure:",
                      errLast,
                    ),
                  );
                }
              }
              return;
            }
          } else {
            shouldIncrementCredit = true;
          }
        }

        // Force Subscribe Check
        let forceChannelsSetting = await Setting.findOne({
          key: "forceChannels",
        });
        let requiredChannels = forceChannelsSetting?.value || [];

        let notJoined: any[] = [];
        if (requiredChannels.length > 0 && ctx.from) {
          for (const channel of requiredChannels) {
            // channel is now {id, link}
            const channelId =
              typeof channel === "string" ? channel : channel.id;
            try {
              const member = await ctx.telegram.getChatMember(
                channelId,
                ctx.from.id,
              );
              if (member.status === "left" || member.status === "kicked") {
                notJoined.push(channel);
              }
            } catch (e) {
              notJoined.push(channel); // assume not joined on error
            }
          }
        }

        if (notJoined.length > 0) {
          const buttons = notJoined.map((ch, idx) => {
            // Use link if present, fallback to t.me link
            const url =
              typeof ch === "object" && ch.link
                ? ch.link
                : `https://t.me/${(typeof ch === "string" ? ch : ch.id).replace("@", "")}`;
            return { text: `Join Channel ${idx + 1}`, url, style: "danger" };
          });

          // Save execution context to be executed on click
          const actionId = Math.random().toString(36).substring(2, 10);
          await PendingAction.create({
            actionId,
            command: userCommand,
            param,
            telegramId: String(ctx.from?.id),
            messageId: ctx.message.message_id,
          });

          await ctx.reply(
            `⚠️ *Subscription Required* for ${userMention}\n\nYou must join our channels to use this bot!`,
            {
              ...replyOptions,
              reply_markup: {
                inline_keyboard: [
                  ...buttons.map((b) => [b] as any),
                  [
                    {
                      text: "Show Result",
                      callback_data: `check_sub:${actionId}`,
                      style: "success",
                    } as any,
                  ],
                ],
              },
            },
          );
          return;
        }

        await executeApiCommand(
          ctx,
          userCommand,
          param,
          cmdDef,
          replyOptions,
          shouldIncrementCredit,
        );
      } catch (e: any) {
        console.error("Bot command execution error:", e);
        try {
          await ctx.reply(`❌ *ERROR HAPPENED*`, {
            parse_mode: "Markdown",
            reply_parameters: { message_id: ctx.message.message_id },
          });
        } catch (innerErr) {
          try {
            await ctx.reply(`❌ ERROR HAPPENED`, {
              reply_parameters: { message_id: ctx.message.message_id },
            });
          } catch (innerErr2) {
            await ctx.reply(`❌ ERROR HAPPENED`).catch(() => {});
          }
        }
      }
    } catch (globalErr: any) {
      console.error("Bot global text error:", globalErr);
    }
  });

  bot.catch((err, ctx) => {
    console.error(`Ooops, encountered an error for ${ctx.updateType}`, err);
  });
}
