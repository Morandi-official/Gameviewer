/* Pure session transitions. 'played' includes the current trick, never unseen cards. */
(function (root, rules) {
  'use strict';
  const seats = ['me', 'next', 'prev'];
  const name = { me: '我', next: '下家', prev: '上家' };
  const limit = (seat, landlord) => seat === landlord ? 20 : 17;
  const after = seat => seats[(seats.indexOf(seat) + 1) % seats.length];
  function check(ok, message) { if (!ok) throw new Error(message); }
  function blank(landlord = 'me') {
    check(seats.includes(landlord), '地主位置有误');
    return { hand: '', landlord, prev: limit('prev', landlord), next: limit('next', landlord),
      leader: null, target: '', passes: 0, played: '', turn: 'me', winner: null, log: [], demo: false };
  }
  function validate(s) {
    check(s && seats.includes(s.landlord) && seats.includes(s.turn), '牌局数据无效');
    check(s.hand.length <= limit('me', s.landlord), '我的手牌超过' + limit('me', s.landlord) + '张');
    check(s.hand === rules.parse(s.hand) && s.played === rules.parse(s.played), '牌序有误');
    rules.parse(s.hand + s.played);
    for (const seat of ['next', 'prev']) {
      check(Number.isInteger(s[seat]) && s[seat] >= (s.winner === seat ? 0 : 1)
        && s[seat] <= limit(seat, s.landlord), name[seat] + '余牌数量有误');
    }
    check(s.hand.length + s.prev + s.next + s.played.length <= 54, '已知牌数超过一副牌，请减少两家余牌');
    check(Array.isArray(s.log) && s.log.every(e => seats.includes(e.seat) && rules.parse(e.cards) === e.cards), '记录有误');
    check(!s.target || (seats.includes(s.leader) && rules.classify(s.target)), '桌面牌型无效');
    return s;
  }
  // Snapshot counts are cards still held, after the table play. Clamp a fresh full
  // hand to make room for a supplied last play, then allow manual correction.
  function snapshot(s, { hand = s.hand, target = s.target, leader = s.leader || 'prev',
    landlord = s.landlord, start = false } = {}) {
    const next = blank(landlord);
    next.hand = rules.parse(hand);
    next.target = start ? '' : rules.parse(target);
    if (next.target) {
      check(['next', 'prev'].includes(leader), '请选择上家或下家出牌');
      check(rules.classify(next.target), '桌面牌无法组成合法牌型');
      next.leader = leader;
      next.played = next.target;
      next.passes = leader === 'next' ? 1 : 0;
    }
    for (const seat of ['prev', 'next']) {
      const max = limit(seat, landlord);
      const count = s[seat] === limit(seat, s.landlord) ? max : s[seat];
      next[seat] = Math.min(count, max - (next.leader === seat ? next.target.length : 0));
    }
    if (start) next.turn = landlord;
    return validate(next);
  }
  function remainingLimit(s, seat) {
    const known = s.log.filter(e => e.seat === seat).reduce((a, e) => a + e.cards.length, 0);
    const initial = s.played.length - s.log.reduce((a, e) => a + e.cards.length, 0);
    const firstSeat = s.log.length ? s.initialLeader : s.leader;
    return limit(seat, s.landlord) - known - (firstSeat === seat ? initial : 0);
  }
  function count(s, seat, n) {
    check(['prev', 'next'].includes(seat), '玩家位置有误');
    const max = remainingLimit(s, seat);
    check(n >= 1 && n <= max, name[seat] + '余牌范围为 1 至 ' + max + ' 张');
    return validate({ ...s, [seat]: n, demo: false });
  }
  function play(s, input) {
    check(!s.winner, '本局已结束');
    check(s.hand, '请先录入我的手牌');
    const seat = s.turn, cards = rules.parse(input);
    const t = { ...s, turn: after(seat), demo: false,
      initialLeader: s.log.length ? s.initialLeader : s.leader,
      log: s.log.concat({ seat, cards }) };
    if (cards) {
      check(rules.classify(cards), '这些牌无法组成合法牌型');
      check(!s.target || rules.beats(cards, s.target), '出牌必须大过桌面牌，或选择过牌');
      if (seat === 'me') {
        for (const c of cards) {
          check(t.hand.includes(c), '所选的牌超过我的手牌');
          t.hand = t.hand.replace(c, '');
        }
      } else {
        check(t[seat] >= cards.length, name[seat] + '没有这么多余牌');
        t[seat] -= cards.length;
      }
      t.played = rules.parse(s.played + cards);
      t.leader = seat;
      t.target = cards;
      t.passes = 0;
      if (seat === 'me' ? !t.hand : !t[seat]) t.winner = seat;
    } else {
      check(s.target, '领出时不能过牌');
      if (++t.passes === 2) {
        t.turn = s.leader;
        t.leader = null;
        t.target = '';
        t.passes = 0;
      }
    }
    return validate(t);
  }
  function demo() {
    const s = snapshot(blank('prev'), { hand: '3344567899TTQQA2X', target: '88', leader: 'prev' });
    return { ...s, demo: true };
  }
  const api = { blank, demo, count, snapshot, play, validate, name, limit, remainingLimit };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Game = api;
})(globalThis, typeof module !== 'undefined' ? require('./engine.js') : globalThis.DDZ);
