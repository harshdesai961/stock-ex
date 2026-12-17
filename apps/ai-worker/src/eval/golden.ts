// The rules assistant's golden set (spec 9.5): questions players ask, each with the chunks that
// answer it. A question counts as found when any of its ids is in the top 5. How to Play repeats
// the rules in teaching form, so its matching section is accepted too. The last questions are
// outside the rules: the right answer there is "not covered".

export interface GoldenQuestion {
  readonly question: string;
  /** Empty: the rules do not cover it. */
  readonly expect: readonly string[];
}

export const GOLDEN: readonly GoldenQuestion[] = [
  { question: 'How many shares are in one lot?', expect: ['rules:1'] },
  { question: 'How many shares does each company have in total?', expect: ['rules:1'] },
  { question: 'Can the bank run out of cash?', expect: ['rules:1'] },
  { question: 'What is the opening price of Kuber Bank?', expect: ['rules:2', 'htp:companies'] },
  {
    question: 'Which price cards does Sanjeevani Pharma have?',
    expect: ['rules:2', 'htp:companies'],
  },
  { question: 'How many cards are in the deck?', expect: ['rules:3', 'htp:companies'] },
  { question: 'How many currency cards are there?', expect: ['rules:3', 'htp:currency'] },
  {
    question: 'Why does the printed rule book say 43 price cards?',
    expect: ['rules:R9', 'rules:3'],
  },
  { question: 'How much cash does everyone start with?', expect: ['rules:4'] },
  { question: 'How many players can play one game?', expect: ['rules:4', 'htp:rooms'] },
  { question: 'How many cards is each player dealt?', expect: ['rules:5', 'htp:period'] },
  { question: 'Who starts trading in the first period?', expect: ['rules:5', 'htp:period'] },
  {
    question: 'How many rounds of trading are there in a period?',
    expect: ['rules:5', 'htp:period'],
  },
  { question: 'Do prices change while we are trading?', expect: ['rules:5', 'htp:period'] },
  {
    question: 'Can I sell shares of an insolvent company?',
    expect: ['rules:5.1', 'rules:6.2', 'htp:insolvency'],
  },
  { question: 'What happens if my turn times out?', expect: ['rules:5.1', 'rules:R5', 'htp:turn'] },
  { question: 'Can I buy two different companies in one turn?', expect: ['rules:5.1', 'htp:turn'] },
  { question: 'In what order is the end of a period resolved?', expect: ['rules:6', 'htp:reveal'] },
  {
    question: 'How does the Share Suspended card work?',
    expect: ['rules:6', 'rules:7', 'htp:windfalls'],
  },
  {
    question: 'How is the effect of the currency cards worked out?',
    expect: ['rules:6', 'rules:R4', 'htp:currency'],
  },
  {
    question: 'How many shares do I need to become Chairman?',
    expect: ['rules:6.1', 'htp:bosses'],
  },
  {
    question: 'Which card can a Director withdraw?',
    expect: ['rules:6.1', 'rules:R11', 'htp:bosses'],
  },
  {
    question: 'Who becomes Chairman if two players both reach 1,00,000 shares?',
    expect: ['rules:6.1', 'rules:R2'],
  },
  {
    question: "What happens when a company's price reaches zero?",
    expect: ['rules:6.2', 'htp:insolvency'],
  },
  {
    question: 'Can an insolvent company recover and trade again?',
    expect: ['rules:6.2', 'htp:insolvency'],
  },
  { question: 'How is the winner decided?', expect: ['rules:6.3', 'htp:winning'] },
  { question: 'How are ties broken at the end of the game?', expect: ['rules:6.3', 'htp:winning'] },
  { question: 'What does Loan Stock Matured give me?', expect: ['rules:7', 'htp:windfalls'] },
  { question: 'When am I allowed to play a Debenture?', expect: ['rules:7', 'htp:windfalls'] },
  {
    question: 'How many shares can I buy with a Rights Issue?',
    expect: ['rules:7', 'htp:windfalls'],
  },
  {
    question: 'Do the other players get an offer when I play a Rights Issue?',
    expect: ['rules:7', 'rules:R1', 'rules:R7'],
  },
  { question: 'How are currency gains and payments rounded?', expect: ['rules:R4', 'rules:6'] },
  {
    question: 'Which card is removed when several are equally negative?',
    expect: ['rules:R6', 'rules:6.1'],
  },
  {
    question: 'Can the lobby limit how many windfall cards one hand gets?',
    expect: ['rules:8', 'rules:R10'],
  },
  { question: 'What does the scaled currency mode change?', expect: ['rules:8', 'rules:6'] },
  { question: 'Does a frozen insolvent company stay at zero?', expect: ['rules:R8', 'rules:6.2'] },
  { question: 'What is the big idea of the game?', expect: ['htp:big-idea', 'rules:intro'] },
  { question: 'How do I join a friend’s room with a code?', expect: ['htp:rooms'] },
  { question: 'What is the capital of France?', expect: [] },
  { question: 'How do I reset my account password?', expect: [] },
];
