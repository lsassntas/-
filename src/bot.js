import "dotenv/config";
import { Telegraf, Markup } from "telegraf";
import {
  getChannelId,
  setChannelId,
  createGiveaway,
  getGiveaway,
  updateGiveawayMessageId,
  addParticipant,
  getParticipants,
  deleteGiveaway,
  listGiveawayIds,
} from "./storage.js";

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_SOURCE = process.env.ADMIN_IDS ?? process.env.ADMIN_ID ?? "";
const ADMIN_IDS = new Set(
  ADMIN_SOURCE
    .split(/[,\s]+/)
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && Number.isInteger(n))
);
const ENV_CHANNEL_ID = process.env.CHANNEL_ID
  ? normalizeChannelId(process.env.CHANNEL_ID)
  : null;

if (!BOT_TOKEN) {
  console.error("Укажите BOT_TOKEN в .env");
  process.exit(1);
}

if (!ADMIN_IDS.size) {
  console.error("Укажите ADMIN_IDS в .env (пример: 111111111,222222222)");
  process.exit(1);
}

/** @param {string} raw */
function normalizeChannelId(raw) {
  const t = raw.trim();
  if (t.startsWith("-")) return t;
  if (/^-?\d+$/.test(t)) return t.startsWith("-") ? t : t === "0" ? "0" : `-${t}`;
  return t;
}

function isAdmin(ctx) {
  return ctx.from ? ADMIN_IDS.has(ctx.from.id) : false;
}

function channelIdOrEnv() {
  return getChannelId() ?? ENV_CHANNEL_ID;
}

function shuffle(array) {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function getLatestGiveawayWithMessageId() {
  const ids = listGiveawayIds();
  let latest = null;
  for (const id of ids) {
    const g = getGiveaway(id);
    if (!g || !g.messageId) continue;
    if (!latest) {
      latest = g;
      continue;
    }
    if (new Date(g.createdAt).getTime() > new Date(latest.createdAt).getTime()) {
      latest = g;
    }
  }
  return latest;
}

async function postWinnersToChannel(ctx, giveawayId, winners) {
  const ch = channelIdOrEnv();
  if (!ch) {
    await ctx.reply(
      "Победители выбраны, но CHANNEL_ID не задан. Задайте /setchannel -100... чтобы публиковать в канал."
    );
    return;
  }

  const g = getGiveaway(giveawayId);
  const participantsCount = g?.participants?.length ?? winners.length;

  // По запросу: ссылка должна вести на последний пост розыгрыша.
  const latestGiveaway = getLatestGiveawayWithMessageId();
  const linkSource = latestGiveaway ?? g;

  // Номер должен соответствовать тому же посту, что и ссылка.
  const shortId = (linkSource?.id ?? giveawayId)
    .replace(/-/g, "")
    .slice(-6)
    .toUpperCase();

  // Пытаемся собрать ссылку на пост в канале.
  let giveawayLink = "—";
  if (linkSource?.messageId && typeof ch === "string" && ch.startsWith("-100")) {
    const internalId = ch.slice(4); // -1001234567890 -> 1234567890
    giveawayLink = `https://t.me/c/${internalId}/${linkSource.messageId}`;
  }

  const finishedAt = new Date().toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const winnerLines = winners.map((p, i) => {
    const namePart = p.username ? `@${p.username}` : (p.first_name ?? "Участник");
    return `${i + 1}. ${namePart} (${p.id})`;
  });

  const channelText = [
    `Розыгрыш #${shortId}`,
    `Ссылка на розыгрыш: ${giveawayLink}`,
    `Кол-во участников: ${participantsCount}`,
    `Кол-во победителей: ${winners.length}`,
    `Розыгрыш завершён по времени: ${finishedAt}`,
    "",
    "🎉 Результаты розыгрыша:",
    "",
    "Победители:",
    winnerLines.join("\n"),
  ].join("\n");

  try {
    await ctx.telegram.sendMessage(ch, channelText);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await ctx.reply(
      `Победители выбраны, но не удалось отправить в канал.\nОшибка: ${msg}`
    );
  }
}

const bot = new Telegraf(BOT_TOKEN);

bot.start(async (ctx) => {
  if (!isAdmin(ctx)) {
    return ctx.reply("Этот бот только для администратора розыгрышей.");
  }
  await ctx.reply(
    [
      "Команды (только для вас):",
      "",
      "/setchannel — задать ID канала (если не задан в .env)",
      "/giveaway Текст поста — опубликовать розыгрыш в канале с кнопкой «Участвовать»",
      "/participants ID — сколько участников у розыгрыша",
      "/list ID — список участников (имена и @username)",
      "/pickmanual ID userId1 [userId2 ...] — вручную выбрать победителей по Telegram id",
      "/pick ID [число] — выбрать случайных победителей и опубликовать в канал",
      "/close ID — удалить розыгрыш из памяти после завершения",
      "",
      "ID розыгрыша бот пришлёт после публикации поста.",
    ].join("\n")
  );
});

bot.command("setchannel", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const arg = ctx.message.text.split(/\s+/).slice(1).join(" ").trim();
  if (!arg) {
    const cur = channelIdOrEnv();
    return ctx.reply(
      cur
        ? `Текущий канал: \`${cur}\`\nЧтобы сменить: /setchannel -1001234567890`
        : "Укажите ID канала: /setchannel -1001234567890",
      { parse_mode: "Markdown" }
    );
  }
  setChannelId(normalizeChannelId(arg));
  await ctx.reply(`Канал сохранён: ${normalizeChannelId(arg)}`);
});

bot.command("giveaway", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const text = ctx.message.text.replace(/^\/giveaway\s*/i, "").trim();
  if (!text) {
    return ctx.reply(
      "Использование: /giveaway Текст вашего поста с условиями розыгрыша"
    );
  }
  const ch = channelIdOrEnv();
  if (!ch) {
    return ctx.reply(
      "Сначала задайте CHANNEL_ID в .env или выполните /setchannel -100..."
    );
  }

  const g = createGiveaway();
  const joinData = `join:${g.id}`;

  const keyboard = Markup.inlineKeyboard([
    Markup.button.callback("Участвовать", joinData),
  ]);

  try {
    const sent = await ctx.telegram.sendMessage(ch, text, {
      reply_markup: keyboard.reply_markup,
    });
    updateGiveawayMessageId(g.id, sent.message_id);
    await ctx.reply(
      [
        "Пост опубликован.",
        "",
        `ID розыгрыша: \`${g.id}\``,
        "",
        "Дальше: /participants, /pick, /list, /close — всегда с этим ID.",
      ].join("\n"),
      { parse_mode: "Markdown" }
    );
  } catch (e) {
    deleteGiveaway(g.id);
    const msg = e instanceof Error ? e.message : String(e);
    await ctx.reply(
      `Не удалось отправить в канал. Проверьте: бот — админ канала, CHANNEL_ID верный, у бота есть право публиковать сообщения.\n\nОшибка: ${msg}`
    );
  }
});

bot.command("participants", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const id = ctx.message.text.split(/\s+/)[1]?.trim();
  if (!id) {
    return ctx.reply("Использование: /participants ID_розыгрыша");
  }
  const g = getGiveaway(id);
  if (!g) return ctx.reply("Розыгрыш не найден.");
  await ctx.reply(`Участников: ${g.participants.length}`);
});

bot.command("list", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const id = ctx.message.text.split(/\s+/)[1]?.trim();
  if (!id) {
    return ctx.reply("Использование: /list ID_розыгрыша");
  }
  const list = getParticipants(id);
  if (!list.length) {
    return ctx.reply("Участников пока нет или неверный ID.");
  }
  const lines = list.map((p, i) => {
    const un = p.username ? `@${p.username}` : "—";
    return `${i + 1}. ${p.first_name ?? "Без имени"} (${un}) id:${p.id}`;
  });
  const chunk = 3500;
  let buf = lines.join("\n");
  while (buf.length) {
    await ctx.reply(buf.slice(0, chunk));
    buf = buf.slice(chunk);
  }
});

bot.command("pick", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const parts = ctx.message.text.split(/\s+/).filter(Boolean);
  const id = parts[1]?.trim();
  const n = Math.max(1, parseInt(parts[2] ?? "1", 10) || 1);
  if (!id) {
    return ctx.reply("Использование: /pick ID_розыгрыша [число_победителей]");
  }
  const list = getParticipants(id);
  if (!list.length) {
    return ctx.reply("Нет участников.");
  }
  if (n > list.length) {
    return ctx.reply(
      `Победителей запрошено ${n}, а участников только ${list.length}.`
    );
  }
  const winners = shuffle(list).slice(0, n);
  const text = winners
    .map((p, i) => {
      const un = p.username ? `@${p.username}` : `id:${p.id}`;
      return `${i + 1}. ${p.first_name ?? ""} ${un}`.trim();
    })
    .join("\n");
  await ctx.reply(`Победители (${winners.length}):\n\n${text}`);
  await postWinnersToChannel(ctx, id, winners);
});

bot.command("pickmanual", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const parts = ctx.message.text.split(/\s+/).filter(Boolean);
  const giveawayId = parts[1]?.trim();
  if (!giveawayId) {
    return ctx.reply(
      "Использование: /pickmanual ID_розыгрыша userId1 [userId2 ...]"
    );
  }

  const list = getParticipants(giveawayId);
  if (!list.length) return ctx.reply("Нет участников или неверный ID розыгрыша.");

  const rawSelection = parts.slice(2).join(" ").trim();
  if (!rawSelection) {
    return ctx.reply(
      "Укажите Telegram id участников через пробел или запятую. Например: /pickmanual ID 12345 67890"
    );
  }

  const tokens = rawSelection.split(/[,\s]+/).filter(Boolean);
  const wanted = tokens
    .map((t) => Number(t))
    .filter((n) => Number.isFinite(n) && Number.isInteger(n));

  if (!wanted.length) {
    return ctx.reply("Не смог распознать userId. Используйте числа Telegram id.");
  }

  const byId = new Map(list.map((p) => [p.id, p]));
  const winnersById = [];
  const seen = new Set();
  for (const userId of wanted) {
    const p = byId.get(userId);
    if (!p) continue;
    if (seen.has(p.id)) continue;
    winnersById.push(p);
    seen.add(p.id);
  }

  // Если ни один userId не совпал, пробуем трактовать значения как индексы из /list (1..N).
  let winners = winnersById;
  if (!winners.length) {
    const maxIndex = list.length;
    const allIndexes = wanted.every((n) => n >= 1 && n <= maxIndex);
    if (!allIndexes) {
      return ctx.reply(
        "Ни один userId не совпал с участниками. Проверьте userId из /list.\nЕсли вы хотели индексы из /list, используйте 1..N."
      );
    }
    winners = wanted
      .map((n) => list[n - 1])
      .filter(Boolean)
      .filter((p, i, arr) => arr.findIndex((x) => x.id === p.id) === i);
  }

  if (!winners.length) return ctx.reply("Не удалось выбрать победителей. Проверьте список участников.");

  const text = winners
    .map((p, i) => {
      const un = p.username ? `@${p.username}` : `id:${p.id}`;
      return `${i + 1}. ${p.first_name ?? ""} ${un}`.trim();
    })
    .join("\n");

  await ctx.reply(`Победители (${winners.length}):\n\n${text}`);
  await postWinnersToChannel(ctx, giveawayId, winners);
});

bot.command("close", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const id = ctx.message.text.split(/\s+/)[1]?.trim();
  if (!id) {
    return ctx.reply("Использование: /close ID_розыгрыша");
  }
  if (!getGiveaway(id)) return ctx.reply("Розыгрыш не найден.");
  deleteGiveaway(id);
  await ctx.reply("Розыгрыш удалён из памяти.");
});

bot.command("giveaways", async (ctx) => {
  if (!isAdmin(ctx)) return;
  const ids = listGiveawayIds();
  if (!ids.length) return ctx.reply("Активных записей нет.");
  await ctx.reply(ids.map((x) => `\`${x}\``).join("\n"), {
    parse_mode: "Markdown",
  });
});

bot.on("callback_query", async (ctx) => {
  const data = ctx.callbackQuery.data;
  if (!data?.startsWith("join:")) {
    return ctx.answerCbQuery();
  }
  const giveawayId = data.slice("join:".length);
  const g = getGiveaway(giveawayId);
  if (!g) {
    // Передаем строкой, чтобы Telegram/клиент не показывал JSON.
    return ctx.answerCbQuery("Розыгрыш уже закрыт или недоступен.", true);
  }
  const from = ctx.from;
  if (!from) return ctx.answerCbQuery();

  const added = addParticipant(giveawayId, {
    id: from.id,
    username: from.username,
    first_name: from.first_name,
  });

  if (added) {
    return ctx.answerCbQuery("Вы участвуете!");
  } else {
    return ctx.answerCbQuery("Вы уже в списке участников.");
  }
});

bot.catch((err, ctx) => {
  console.error("Ошибка:", err);
  if (ctx.chat?.id && ADMIN_IDS.has(ctx.chat.id)) {
    ctx.reply?.("Внутренняя ошибка бота. Смотрите лог в консоли.");
  }
});

bot.launch().then(() => {
  console.log("Бот запущен. Остановка: Ctrl+C");
});

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
