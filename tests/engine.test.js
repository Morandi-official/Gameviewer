'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, format, classify, moves, beats, suggest } = require('../web/engine.js');

const deck = [...'3456789TJQKA2'].map(c => c.repeat(4)).join('') + 'XY';
function without(cards, played) {
  for (const c of played) {
    assert.ok(cards.includes(c), c + ' missing in ' + cards);
    cards = cards.replace(c, '');
  }
  return cards;
}

test('normalization, formatting and deck limits', () => {
  assert.equal(parse(' y 10,3·２、Ａk 小王 | t '), '3TTKA2XY');
  assert.equal(parse('大王、小王 １０；9'), '9TXY');
  assert.equal(parse('王炸'), 'XY');
  assert.equal(format('TTXY'), '10 10 小王 大王');
  assert.equal(format(''), '');
  assert.equal(parse(format(deck)), deck);
  for (const text of ['1', '0', '10K!', '2王', 'aAAAA', 'X小王', '大王Y', null]) {
    assert.throws(() => parse(text));
  }
});

test('all move families, with comparison rank taken from the body', () => {
  const examples = [
    ['T', 'single', 10], ['22', 'pair', 15], ['444', 'triple', 4], ['AAA2', 'tripleSingle', 14],
    ['555KK', 'triplePair', 5], ['Y3333X', 'quadSingles', 3], ['444422', 'quadSingles', 4],
    ['QQQQKKAA', 'quadPairs', 12], ['TJQKA', 'straight', 14], ['33445566', 'pairs', 6],
    ['KKKAAA', 'plane', 14], ['333444XY', 'planeSingles', 4], ['33344455', 'planeSingles', 4],
    ['333444555666778899TT', 'planePairs', 6], ['2222', 'bomb', 15], ['XY', 'rocket', 17]
  ];
  for (const [cards, type, high] of examples) {
    const result = classify(cards);
    assert.equal(result?.type, type, cards);
    assert.equal(result.high, high, cards);
    assert.equal(result.size, cards.length);
    assert.equal(result.cards, parse(cards));
    assert.ok(moves(cards).includes(result.cards), cards);
  }
  for (const cards of ['', 'TTTTT', 'XX', '344', 'TJQA2', 'JQKA2', '3344', '333455',
    'KKAA22', 'AAA222', '33334445', '333444555777', '3334445555', '33334444', '44445566X']) {
    assert.equal(classify(cards), null, cards);
  }
});

test('only same-family answers of equal length, bombs, and rockets beat a play', () => {
  assert.equal(beats('4', ''), true);
  assert.equal(beats('4', '4'), false);
  assert.equal(beats('778899', '334455'), true);
  assert.equal(beats('44455567', '333444XY'), true);
  assert.equal(beats('44455566', '3334445566'), false);
  assert.equal(beats('456789', '34567'), false);
  assert.equal(beats('4445', '33322'), false);
  assert.equal(beats('4444', '3333'), true);
  assert.equal(beats('3333', 'Y'), true);
  assert.equal(beats('XY', '2222'), true);
  assert.equal(beats('2222', 'XY'), false);
  assert.equal(beats('XY', 'XY'), false);
  assert.equal(beats('XY', '99J'), false);
  assert.deepEqual(moves('33334455KKXY', 'XY'), []);
  assert.deepEqual(moves('33334455KKXY', 'QQ').sort(), ['3333', 'KK', 'XY']);
});

function subsets(hand) {
  let result = [''];
  for (const rank of new Set(hand)) {
    const n = [...hand].filter(c => rank === c).length;
    result = result.flatMap(s => Array.from({ length: n + 1 }, (_, i) => s + rank.repeat(i)));
  }
  return result;
}

test('move generation agrees with exhaustive subhand classification, without duplicates', () => {
  for (const hand of ['333344445556XY', '334455667788XY', '33344455566677', '3456789TJQKA2', 'QQQKKKAAA2222X']) {
    const valid = subsets(hand).filter(classify);
    assert.deepEqual(moves(hand).sort(), valid.sort(), hand);
    for (const goal of ['3', 'TT', '4444', '33344456', '3334445566']) {
      const expected = valid.filter(c => beats(c, goal));
      assert.deepEqual(moves(hand, goal).sort(), expected, hand + ' vs ' + goal);
    }
  }
});

test('reject empty, impossible, and contradictory game states', () => {
  for (const state of [
    { hand: '' }, { hand: '333344445555666677778' }, { hand: '44', target: '45' },
    { hand: 'XXXX' }, { hand: 'Y', target: 'Y' }, { hand: '8', target: '44', played: '45' },
    { hand: '77', played: '777' }, { hand: 'AA', prev: 0 },
    { hand: 'A', next: 18 }, { hand: 'A', landlord: 'fourth' }, { hand: '2', played: deck.slice(0, 40) }
  ]) assert.throws(() => suggest(state));
  assert.equal(suggest({ hand: 'Y', target: '2', played: '22' })[0].cards, 'Y');
});

test('finishing, reclaiming control with a rocket and mandatory passes', () => {
  for (const hand of ['33344455', '33334455', '3456789TJQKA', '333444555666778899TT', 'XY']) {
    const [best] = suggest({ hand });
    assert.equal(best.cards, hand);
    assert.equal(best.turns, 0);
  }
  const [rocket] = suggest({ hand: '334455XY', target: 'KK' });
  assert.equal(rocket.cards, 'XY');
  assert.equal(rocket.turns, 1);
  assert.deepEqual(suggest({ hand: '33334444', target: 'XY' }).map(s => s.cards), ['']);
  assert.equal(suggest({ hand: '33334444', target: 'XY' })[0].turns, 2);
});

test('cooperation and one-card danger influence the ranking', () => {
  const state = { hand: '3456789K', target: '4', leader: 'prev' };
  assert.equal(suggest({ ...state, landlord: 'next' })[0].cards, '');
  assert.equal(suggest({ ...state, landlord: 'prev' })[0].cards, 'K');
  assert.equal(suggest({ hand: '3K', next: 1 })[0].cards, 'K');
  assert.equal(suggest({ hand: '3KQ', next: 1, target: '3' })[0].cards, 'K');
  assert.equal(suggest({ hand: '3456789K', next: 1 })[0].cards, '3456789');
  assert.equal(suggest({ hand: '3KQ', next: 1, landlord: 'prev' })[0].cards, '3');
  assert.equal(suggest({ hand: '33445566QQ2XY', target: 'QQ', prev: 1 })[0].cards, 'XY');
});

test('endgame solver distinguishes the hidden cards and accounts for two passes', () => {
  const hand = '39';
  const lookup = unseen => suggest({ hand, played: without(deck, hand + unseen), next: 1, prev: 1 });
  assert.equal(lookup('67')[0].cards, '9');
  assert.equal(lookup('67')[0].turns, 1);
  // Four out of six physical deals split the aces. In those deals 33
  // cannot be overtaken, while opening 9 loses in all six deals.
  const pairWins = suggest({ hand: '339', played: without(deck, '3398JAA'), next: 2, prev: 2 });
  assert.equal(pairWins[0].cards, '33');
  const enemyPassed = suggest({ hand: '45', target: '3', played: without(deck, '4567'),
    next: 1, prev: 1, leader: 'next', landlord: 'prev' });
  assert.equal(enemyPassed[0].cards, '');
});

test('suggested residues use the minimum number of plays on small hands', () => {
  const memo = new Map([['', 0]]);
  function exact(hand) {
    if (!memo.has(hand)) {
      const plays = moves(hand).filter(c => c[0] === hand[0]);
      memo.set(hand, Math.min(...plays.map(c => 1 + exact(without(hand, c)))));
    }
    return memo.get(hand);
  }
  for (const hand of ['345679TJ', '33344455XY', '333344556677', '33344455566677', '3345678899']) {
    for (const target of ['', '3', 'KK', '22', 'XY']) {
      if (target && without(deck, hand).indexOf(target) < 0) continue;
      for (const rec of suggest({ hand, target })) {
        assert.equal(rec.turns, exact(without(hand, rec.cards)), hand + ' / ' + rec.cards);
      }
    }
  }
});

function shuffler(seed) {
  function rand(n) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * n);
  }
  return function shuffle() {
    const shuffled = [...deck];
    for (let j = 53; j > 0; --j) {
      const k = rand(j + 1);
      [shuffled[j], shuffled[k]] = [shuffled[k], shuffled[j]];
    }
    return shuffled.join('');
  };
}

test('randomized full deals yield only legal deterministic suggestions', () => {
  const shuffle = shuffler(2345);
  for (let i = 0; i < 80; ++i) {
    const shuffled = shuffle();
    const hand = parse(shuffled.slice(0, 20));
    const opponents = moves(shuffled.slice(20, 37));
    const target = i % 2 ? opponents[(i * 31) % opponents.length] : '';
    const state = { hand, target, prev: 17 - target.length };
    const picks = suggest(state);
    assert.ok(picks.length > 0 && picks.length <= 3);
    assert.deepEqual(picks, suggest(state));
    assert.equal(new Set(picks.map(p => p.cards)).size, picks.length);
    for (const p of picks) {
      assert.ok(p.cards ? beats(p.cards, target) : target);
      without(hand, p.cards);
      assert.ok(p.name && p.reason && Number.isInteger(p.turns));
    }
  }
});

test('75 complete self-play games preserve the deck and finish without an invalid move', () => {
  const shuffle = shuffler(35962);
  const seat = ['me', 'next', 'prev'];
  for (let game = 0; game < 75; ++game) {
    const shuffled = shuffle();
    const hands = [shuffled.slice(0, 20), shuffled.slice(20, 37), shuffled.slice(37)].map(parse);
    let last = 0, target = '', played = '';
    for (let i = 0; hands.every(Boolean); ++i) {
      assert.ok(i < 162, 'at least one card must be played every three turns');
      const turn = i % 3;
      if (turn === last) target = '';
      const [pick] = suggest({
        hand: hands[turn], landlord: seat[(3 - turn) % 3], leader: seat[(last + 3 - turn) % 3],
        target, played, next: hands[(turn + 1) % 3].length, prev: hands[(turn + 2) % 3].length
      });
      if (!pick.cards) {
        assert.ok(target, 'cannot pass on an empty table');
        continue;
      }
      assert.ok(beats(pick.cards, target));
      hands[turn] = without(hands[turn], pick.cards);
      played += pick.cards;
      target = pick.cards;
      last = turn;
    }
    assert.equal(parse(played + hands.join('')), deck);
  }
});

test('do not hand an opponent a free final lead when a reply is possible', () => {
  const state = { hand: '334', target: '3', leader: 'next', landlord: 'me', next: 1, prev: 5 };
  assert.equal(suggest(state)[0].cards, '4');
  assert.equal(suggest({ ...state, landlord: 'next' })[0].cards, '4');
  assert.equal(suggest({ ...state, landlord: 'prev' })[0].cards, '');
});

test('break a straight to avoid conceding the last lead', () => {
  const state = { hand: '34567', target: '3', landlord: 'next', leader: 'next', next: 1, prev: 7 };
  assert.equal(suggest(state)[0].cards,'7');
});
