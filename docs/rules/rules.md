# stock-ex rules

The rules the engine (`packages/engine`) implements, in our own words. The source of truth is
`docs/PROJECT_SPEC.md` section 4; this file restates it precisely and records every ruling we
made where the spec or the printed rule book leaves a gap. **Never change a rule silently:** a
change here needs both developers' agreement in a pull request.

Section 9 lists the rulings. Each has an id (R1, R2, …) that tests and code comments cite.

## 1. Money and shares

- Money is whole rupees, always integers. Indian grouping in the UI: ₹6,00,000.
- Shares move in lots of **1,000**. Every quantity is a positive multiple of 1,000.
- Each company has **2,00,000 shares** in total. Whatever the players don't hold, the bank holds.
  The bank never runs out of cash.

## 2. Companies

Six fictional companies, configured in `packages/engine/src/config/companies.ts`:

| Id | Name | Opening price | Price-card values (each twice) |
|---|---|---|---|
| C1 | Sanjeevani Pharma | ₹20 | +10, +5, −5, −10 |
| C2 | Kuber Bank | ₹25 | ±15, ±10, ±5 |
| C3 | Vajra Motors | ₹40 | ±15, ±10, ±5 |
| C4 | Agni Energy | ₹55 | ±20, ±15, ±10, ±5 |
| C5 | Sagar Industries | ₹75 | ±25, ±20, ±15, ±10, ±5 |
| C6 | Vidya Infotech | ₹80 | ±30, ±25, ±20, ±15, ±10, ±5 |

Each company's cards add up to zero.

## 3. The deck: 108 cards

- **92 price cards:** the 46 values above, two of each. (The printed rule book says 43; that is a
  misprint, R9.)
- **8 currency cards:** four `+10%` and four `−10%`.
- **8 windfall cards:** two each of Share Suspended, Loan Stock Matured, Debenture and Rights Issue.

## 4. Setting up

- 2 to 6 players sit in fixed seats 0 to 5. "Clockwise" means increasing seat number, wrapping
  from the last seat back to seat 0.
- Everyone starts with the same cash: ₹6,00,000 by default, ₹6,00,000 to ₹10,00,000 in the lobby.
- Prices start at the opening prices. Nobody holds shares, and no company is insolvent.
- Lobby settings the engine reads: number of Bargain Periods (default 5, 1 to 20), starting cash
  and the house rules in section 8. The turn timer and the other room settings belong to the
  server.

## 5. A Bargain Period

1. **Deal.** All 108 cards are shuffled with the game's seeded random generator, and each player
   gets 10 face-down cards. Hands are private. Cards nobody was dealt are out for this period.
   Every period starts from a fresh full deck.
2. **Who starts.** In period 1 the starting player is drawn with the same seeded generator. Each
   later period starts one seat clockwise from the previous one.
3. **Trading.** Three rounds. In each round every player makes exactly one transaction, clockwise
   from the starting player. Prices do not move during trading.
4. **The tape.** Every transaction is public: who, what, how many, at what price. Cards are never
   shown while trading.
5. After 3 × (number of players) transactions, the period ends (section 6).

### 5.1 Transactions: exactly one per turn

- **Buy** a company: a positive multiple of 1,000 shares at the current price. Allowed only if you
  have the cash, the bank has the shares, and the company is not insolvent.
- **Sell** a company: a positive multiple of 1,000, no more than you hold, at the current price.
  Not allowed while the company is insolvent.
- **Play a windfall:** Loan Stock Matured, Debenture or Rights Issue (section 7).
- **Pass:** do nothing. A turn that times out is a pass.

One transaction covers one company. An action either happens completely or not at all: an
illegal action changes nothing and returns a reason.

## 6. End of the period, in this exact order

1. **Reveal.** Every hand is shown to everyone.
2. **Privileges.** Chairmen and Directors may withdraw cards (section 6.1). At most one card is
   withdrawn per company.
3. **Movement.** For each company, add up its price cards still in play.
4. **Share Suspended.** Each Share Suspended card may freeze one company, so its movement this
   period is 0. Holders decide one at a time, clockwise from the starting player. A player with
   two such cards decides once for each. An unused card is simply discarded.
5. **New prices.** Every company that isn't frozen moves: `new price = max(0, price + movement)`.
6. **Currency.** Net = number of `+10%` cards − number of `−10%` cards in all hands.
   - Net above 0: every player receives 10% of their cash.
   - Net below 0: every player pays 10% of their cash.
   - Net 0: nothing happens.
   - Each player's amount is rounded to the nearest ₹5,000, with exact halves rounded up (R4).
     A payment can never take cash below zero.
   - With the `scaled` house rule the rate is 10% × |net| instead.
7. **Insolvency.** Update which companies are insolvent (section 6.2).
8. **Clean up.** All hands are discarded, including unplayed windfalls.
9. **Next.** After the last period the game is over (section 6.3). Otherwise the next period
   starts at step 1 of section 5.

Withdrawn and frozen cards still count towards currency: only price cards are withdrawn, and a
freeze only affects movement.

### 6.1 Chairman and Director

Worked out at the end of the period from holdings at that moment, separately for each company.

- **Chairman:** holds at least 1,00,000 shares. Only one per company: if two players qualify,
  whoever reached 1,00,000 first is Chairman (R2). The Chairman may withdraw **the single most
  negative card of that company from all revealed hands**, or decline. Only cards below zero
  count (R11). If several cards share that value, it doesn't matter which is removed; the engine
  takes the first one clockwise from the starting player (R6).
- **Director:** holds 50,000 to 99,000 shares. If several players qualify, the largest holding
  wins; on equal holdings, whoever reached that holding first (R2). The Director may withdraw
  **one card of that company from their own hand**, any one by default (house rule
  `directorMayWithdrawAnyOwnCard`), or decline. A Director with no card of that company has
  nothing to withdraw.
- **One withdrawal per company.** The Chairman goes first. The Director acts only if there is no
  Chairman or the Chairman declines.
- **Timing (R3).** All Chairmen decide at the same time under one timer. Then all Directors who
  are allowed to act decide at the same time under a second timer. On timeout a Chairman
  withdraws the most negative card, if there is one, and a Director withdraws their own most
  negative card of that company, if they have one.
- A player can be Chairman or Director of several companies at once.
- The table shows each company's current Chairman and Director at all times.

### 6.2 Insolvency

- A company whose price reaches ₹0 is **insolvent** for the next period: nobody may buy, sell or
  play a Rights Issue on it. Holders keep their shares, which are worth nothing.
- The price stays at 0 and never goes negative. Its cards are still dealt and revealed.
- At the next end of period, a positive movement lifts it above 0 and it trades again.

### 6.3 Winning

Final net worth = cash + Σ (shares held × final price). The highest net worth wins. Ties are broken
by more cash, and if that is equal too, the players share the placement. The results screen shows
the full breakdown.

## 7. Windfall cards

Loan Stock Matured, Debenture and Rights Issue are each a transaction: playing one uses your turn
and takes the card out of your hand. Share Suspended is not a transaction; it is only used in
step 4 of section 6.

- **Loan Stock Matured:** receive ₹1,00,000 from the bank.
- **Debenture:** allowed only if you hold shares in a company that is **insolvent right now**.
  Choose one such company: all your shares in it go back to the bank, and you receive its
  **opening price** for each (house rule `debentureRedeemPrice`).
- **Rights Issue:** choose a company that is not insolvent and in which you hold shares.
  1. You may buy up to `floor(holding ÷ 2 ÷ 1,000) × 1,000` extra shares at a fixed **₹10 a
     share**. Holding 13,000 gives up to 6,000.
  2. Whether or not you buy any, **every other player holding that company** then gets the same
     offer on their own holding, one at a time, clockwise from you (R1). Each may take any
     multiple of 1,000 up to their entitlement, within their cash and the shares the bank has
     left, or decline. A timeout is a decline. A holder who could take nothing (1,000 shares
     held, no cash, or the bank is out of shares) is skipped, since declining is their only
     answer.
  3. Entitlements use holdings at the moment the card is played (R7). Total supply never goes
     above 2,00,000: if the bank runs short, the card holder is served first, then clockwise
     order.

## 8. House rules (lobby settings)

| Setting | Default | Meaning |
|---|---|---|
| `currencyMode` | `flat` | `flat`: ±10% when net ≠ 0. `scaled`: ±10% × \|net\|. |
| `debentureRedeemPrice` | `opening` | `opening` price, or `lastNonZero`: the last price above 0 before it became insolvent. |
| `directorMayWithdrawAnyOwnCard` | `true` | `false`: the Director may only withdraw their own most negative card of that company. |
| `maxWindfallsPerHand` | `null` | A number caps how many windfalls one hand can be dealt (R10); `null` means no limit, as in the rule book. |

The UI offers quick lot sizes (1K, 5K, 10K, Max) and a slider; the engine accepts any multiple
of 1,000.

## 9. Rulings

Where the spec or rule book left a gap, this is what we decided.

| Id | Ruling | Decided |
|---|---|---|
| R1 | A Rights Issue opens the offer to the other holders even if the card holder buys no shares. | Confirmed by the developers, 2026-12-09 |
| R2 | "Reached first" is the action sequence number of the moment a player's holding last rose to that threshold or above. Falling below it clears the record; climbing back starts a new, later one. Rights Issue purchases count as actions. For Directors, who are compared on equal holdings, "reached that holding" is when the holding last changed to its current amount. Any tie left after that goes to the first seat clockwise from the starting player. | Confirmed, 2026-12-09 |
| R3 | Privileges are decided all at once: all Chairmen together under one timer, then the Directors who may act together under a second timer. | Confirmed, 2026-12-09 |
| R4 | Currency amounts round to the nearest ₹5,000 with exact halves rounded up (₹2,500 → ₹5,000), for gains and payments alike. A payment is capped at the player's cash. | Confirmed, 2026-12-09 |
| R5 | Timeouts: a trading turn passes; Chairman and Director withdraw their most negative card as in section 6.1; Share Suspended and Rights Issue offers decline. | From the spec |
| R6 | When several cards are equally "most negative", the engine removes the first one found clockwise from the starting player, then in deal order. It only matters for the replay; the effect is the same. | Engine default |
| R7 | Rights Issue entitlements for everyone use holdings at the moment the card is played, not after earlier offers in the same round. | Engine default |
| R8 | Movement and freezes apply to insolvent companies too: a frozen insolvent company stays at 0. | Engine default |
| R9 | The rule book's "Total 43" price cards is a misprint: 46 distinct values × 2 = 92, which makes 108 cards with the currency and windfall cards. | From the spec |
| R10 | With `maxWindfallsPerHand` set, cards are still dealt one at a time clockwise; a windfall that would take a hand over the cap is set aside (out for the period) and that player takes the next card instead. | Engine default |
| R11 | "Most negative card" means the lowest card *below zero*. If no card of a company below zero is in play, its Chairman has nothing to withdraw and the Director may act instead. On timeout a Director withdraws only a card below zero; with `directorMayWithdrawAnyOwnCard` off, a Director's only option is their own card below zero. | Engine default |
