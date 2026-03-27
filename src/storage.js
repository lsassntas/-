import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "..", "data", "store.json");

/** @typedef {{ id: number, username?: string, first_name?: string }} Participant */

/** @typedef {{
 *   id: string,
 *   messageId?: number,
 *   createdAt: string,
 *   participants: Participant[]
 * }} Giveaway */

function ensureDir() {
  const dir = path.dirname(DATA_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function load() {
  ensureDir();
  if (!fs.existsSync(DATA_PATH)) {
    return { channelId: null, giveaways: /** @type {Record<string, Giveaway>} */ ({}) };
  }
  try {
    const raw = fs.readFileSync(DATA_PATH, "utf8");
    const data = JSON.parse(raw);
    if (!data.giveaways) data.giveaways = {};
    return data;
  } catch {
    return { channelId: null, giveaways: {} };
  }
}

function save(data) {
  ensureDir();
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), "utf8");
}

export function getChannelId() {
  return load().channelId;
}

export function setChannelId(channelId) {
  const data = load();
  data.channelId = channelId;
  save(data);
}

export function createGiveaway() {
  const data = load();
  const id = randomUUID();
  const giveaway = {
    id,
    createdAt: new Date().toISOString(),
    participants: [],
  };
  data.giveaways[id] = giveaway;
  save(data);
  return giveaway;
}

export function getGiveaway(id) {
  return load().giveaways[id] ?? null;
}

export function updateGiveawayMessageId(giveawayId, messageId) {
  const data = load();
  const g = data.giveaways[giveawayId];
  if (!g) return;
  g.messageId = messageId;
  save(data);
}

export function addParticipant(giveawayId, participant) {
  const data = load();
  const g = data.giveaways[giveawayId];
  if (!g) return false;
  if (g.participants.some((p) => p.id === participant.id)) return false;
  g.participants.push(participant);
  save(data);
  return true;
}

export function getParticipants(giveawayId) {
  const g = getGiveaway(giveawayId);
  return g ? [...g.participants] : [];
}

export function deleteGiveaway(giveawayId) {
  const data = load();
  delete data.giveaways[giveawayId];
  save(data);
}

export function listGiveawayIds() {
  return Object.keys(load().giveaways);
}
