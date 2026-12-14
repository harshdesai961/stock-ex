import type { CompanyId } from '@stock-ex/engine';
import type { ChatMessage } from '@stock-ex/shared';
import type { CompanyView, TableView, TraderView } from './table-view';

// A made-up position in round 2 of period 4, used by the dev preview page and the tests.
// Every company's shares add up to 2,00,000 between the traders and the bank.

const COMPANIES: CompanyView[] = [
  {
    id: 'C1',
    price: 25,
    history: [20, 15, 20, 25],
    bankShares: 70_000,
    chairmanId: 'asha',
    directorId: null,
  },
  {
    id: 'C2',
    price: 10,
    history: [25, 30, 25, 10],
    bankShares: 22_000,
    chairmanId: null,
    directorId: 'kabir',
  },
  {
    id: 'C3',
    price: 40,
    history: [40, 45, 40, 40],
    bankShares: 1_50_000,
    chairmanId: null,
    directorId: null,
  },
  {
    id: 'C4',
    price: 0,
    history: [55, 30, 15, 0],
    bankShares: 1_50_000,
    chairmanId: null,
    directorId: null,
  },
  {
    id: 'C5',
    price: 95,
    history: [75, 80, 75, 95],
    bankShares: 90_000,
    chairmanId: null,
    directorId: 'ravi',
  },
  {
    id: 'C6',
    price: 110,
    history: [80, 95, 80, 110],
    bankShares: 85_000,
    chairmanId: 'mia',
    directorId: null,
  },
];

const price = (id: CompanyId) => COMPANIES.find((c) => c.id === id)?.price ?? 0;

function trader(
  base: Omit<TraderView, 'netWorth' | 'afk'> & { holdings: Partial<Record<CompanyId, number>> },
): TraderView {
  const shares = Object.entries(base.holdings).reduce(
    (sum, [id, qty]) => sum + qty * price(id as CompanyId),
    0,
  );
  return { ...base, afk: false, netWorth: base.cash + shares };
}

const TRADERS: TraderView[] = [
  trader({
    id: 'asha',
    name: 'Asha',
    seat: 0,
    cash: 3_12_000,
    netWorthChange: 2_10_000,
    holdings: { C1: 1_05_000, C2: 30_000, C3: 20_000, C5: 20_000 },
    cardsInHand: 10,
    lastMove: 'Bought 10,000 Sanjeevani Pharma @ ₹25',
    connected: true,
    isBot: false,
  }),
  trader({
    id: 'ravi',
    name: 'Ravi',
    seat: 1,
    cash: 2_40_000,
    netWorthChange: -85_000,
    holdings: { C2: 60_000, C4: 10_000, C5: 60_000, C6: 5_000 },
    cardsInHand: 10,
    lastMove: 'Passed',
    connected: true,
    isBot: false,
  }),
  trader({
    id: 'mia',
    name: 'Mia',
    seat: 2,
    cash: 4_55_000,
    netWorthChange: 3_40_000,
    holdings: { C2: 13_000, C3: 30_000, C6: 1_10_000 },
    cardsInHand: 9,
    lastMove: 'Played Loan Stock Matured',
    connected: true,
    isBot: false,
  }),
  trader({
    id: 'kabir',
    name: 'Kabir',
    seat: 3,
    cash: 1_90_000,
    netWorthChange: -1_50_000,
    holdings: { C1: 25_000, C2: 75_000, C4: 40_000, C5: 30_000 },
    cardsInHand: 10,
    lastMove: 'Sold 5,000 Kuber Bank @ ₹10',
    connected: false,
    isBot: false,
  }),
];

export const SAMPLE_TABLE: TableView = {
  code: 'AB2CD',
  period: 4,
  periods: 5,
  round: 2,
  phase: 'TRADING',
  turn: { traderId: 'ravi', secondsLeft: 24, totalSeconds: 45 },
  traders: TRADERS,
  companies: COMPANIES,
  youId: 'asha',
  hand: [
    { kind: 'price', id: 'k1', companyId: 'C1', value: 10 },
    { kind: 'price', id: 'k2', companyId: 'C1', value: -5 },
    { kind: 'price', id: 'k3', companyId: 'C2', value: -15 },
    { kind: 'price', id: 'k4', companyId: 'C3', value: 5 },
    { kind: 'price', id: 'k5', companyId: 'C5', value: 20 },
    { kind: 'price', id: 'k6', companyId: 'C6', value: -10 },
    { kind: 'price', id: 'k7', companyId: 'C6', value: 25 },
    { kind: 'currency', id: 'k8', up: true },
    { kind: 'windfall', id: 'k9', windfall: 'RIGHTS_ISSUE' },
    { kind: 'windfall', id: 'k10', windfall: 'SHARE_SUSPENDED' },
  ],
  tape: [
    { id: 't9', text: 'Asha bought 10,000 Sanjeevani Pharma @ ₹25', tone: 'up', atSeconds: 1398 },
    { id: 't8', text: 'Kabir sold 5,000 Kuber Bank @ ₹10', tone: 'down', atSeconds: 1361 },
    {
      id: 't7',
      text: 'Mia played Loan Stock Matured (+₹1,00,000)',
      tone: 'neutral',
      atSeconds: 1322,
    },
    { id: 't6', text: 'Ravi passed', tone: 'neutral', atSeconds: 1290 },
    { id: 't5', text: 'Asha bought 5,000 Sagar Industries @ ₹95', tone: 'up', atSeconds: 1251 },
    { id: 't4', text: 'Kabir bought 10,000 Kuber Bank @ ₹10', tone: 'up', atSeconds: 1214 },
    { id: 't3', text: 'Mia sold 5,000 Vajra Motors @ ₹40', tone: 'down', atSeconds: 1180 },
    { id: 't2', text: 'Period 4 dealt: 10 cards each', tone: 'neutral', atSeconds: 1162 },
    {
      id: 't1',
      text: 'Agni Energy is insolvent: no trading this period',
      tone: 'down',
      atSeconds: 1160,
    },
  ],
  gameSeconds: 1412,
  spectators: ['Neel', 'Priya'],
};

// A fixed clock for the sample chat, so the server and the browser render the same times.
const CHAT_START = Date.parse('2026-12-07T20:15:00+05:30');

/** Sample table chat for the preview. */
export const SAMPLE_CHAT: readonly ChatMessage[] = [
  { id: 'c1', memberId: 'kabir', name: 'Kabir', text: 'Agni to zero :loudly-crying-face:' },
  { id: 'c2', memberId: 'mia', name: 'Mia', text: 'Vidya is my rocket :rocket:' },
  { id: 'c3', memberId: 'ravi', name: 'Ravi', text: 'Who is holding Kuber? :bear:' },
  { id: 'c4', memberId: 'asha', name: 'Asha', text: 'Not telling :face-with-tears-of-joy:' },
].map((message, i) => ({ ...message, sentAt: CHAT_START + i * 70_000 }));
