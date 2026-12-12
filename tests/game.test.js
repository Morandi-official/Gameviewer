'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Game = require('../web/game');
const DDZ = require('../web/engine');

test('taking a mid-round snapshot accounts for the previous pass and table cards', () => {
  const s = Game.snapshot(Game.blank('next'), { hand:'3388', leader:'next', target:'77' });
  assert.equal(s.turn, 'me');
  assert.equal(s.passes, 1);
  assert.equal(s.next, 18);
  assert.equal(s.played, '77');
  assert.throws(() => Game.count(s, 'next', 19));
  const round = Game.play(s, '');
  assert.equal(round.turn, 'next');
  assert.equal(round.leader, null);
  assert.equal(round.target, '');
  assert.equal(round.passes, 0);
  assert.equal(round.played, '77');
  assert.throws(() => Game.count(round, 'next', 19));
  assert.throws(() => Game.play(round, ''));
  assert.equal(s.target, '77');
});

test('start on the actual landlord and log every turn, including both passes', () => {
  const s = Game.snapshot(Game.blank('next'), { hand:'QQKA', start:true });
  const afterPair = Game.play(s,'44');
  assert.equal(afterPair.turn, 'prev');
  assert.equal(afterPair.next, 18);
  const myTurn = Game.play(afterPair, '');
  assert.equal(myTurn.turn, 'me');
  assert.equal(myTurn.leader, 'next');
  assert.equal(myTurn.passes, 1);
  const answered = Game.play(myTurn, 'QQ');
  assert.equal(answered.hand, 'KA');
  assert.equal(answered.played, '44QQ');
  assert.throws(() => Game.play(answered,'5'));
  const lead = Game.play(Game.play(answered,''),'');
  assert.equal(lead.turn, 'me');
  assert.equal(lead.target, '');
  assert.equal(lead.passes, 0);
  assert.deepEqual(lead.log.map(e => e.seat), ['next','prev','me','next','prev']);
  assert.doesNotThrow(() => DDZ.suggest(lead));
});

test('validate card availability, ranks across players, reply shape and role limits', () => {
  const s = Game.snapshot(Game.blank('prev'), { hand:'44JJJX', target:'33' });
  for (const cards of ['K','QQ','33','34','J']) assert.throws(() => Game.play(s,cards));
  const reply = Game.play(s,'44');
  assert.throws(() => Game.play(reply,'JJ'));
  assert.throws(() => Game.play(reply,'XY'));
  assert.throws(() => Game.snapshot(s, { target:'TTQ' }));
  assert.throws(() => Game.snapshot(s, { target:'X' }));
  assert.throws(() => Game.snapshot(s, { hand:'333444555666777888',target:'' }));
  assert.throws(() => Game.count(s,'prev',0));
  assert.throws(() => Game.count(s,'me',3));
  assert.equal(Game.snapshot(s, { landlord:'next' }).next, 20);
});

test('either side can finish and an ended game accepts no further action', () => {
  const s = Game.snapshot(Game.blank(), { hand:'XY', target:'2222' });
  const win = Game.play(s, DDZ.suggest(s)[0].cards);
  assert.equal(win.hand, '');
  assert.equal(win.winner, 'me');
  assert.throws(() => Game.play(win,''));
  const t = Game.snapshot(Game.blank('prev'), { hand:'QA', start:true });
  const lost = Game.play(Game.count(t,'prev',2),'JJ');
  assert.equal(lost.winner, 'prev');
  assert.equal(lost.prev, 0);
  assert.throws(() => Game.play(lost,''));
});

test('complete tracked games conserve all cards and yield a single winner', () => {
  const ranks = '3456789TJQKA2', deck = ranks.repeat(4) + 'XY';
  let seed = 42;
  for (const landlord of ['me','prev','next']) {
    const stack = [...deck];
    for (let i = stack.length - 1; i; i--) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      [stack[i], stack[j]] = [stack[j], stack[i]];
    }
    const hands = {};
    for (const x of ['me','prev','next']) hands[x] = DDZ.parse(stack.splice(0,Game.limit(x, landlord)).join(''));
    let s = Game.snapshot(Game.blank(landlord), {hand:hands.me, start:true});
    while (!s.winner) {
      assert.ok(s.log.length < 160);
      const actor = s.turn;
      const cards = actor === 'me' ? DDZ.suggest(s)[0].cards : DDZ.moves(hands[actor],s.target)[0] || '';
      for (const card of cards) hands[actor] = hands[actor].replace(card,'');
      s = Game.play(s,cards);
      assert.equal(DDZ.parse(Object.values(hands).join('') + s.played), DDZ.parse(deck));
      assert.equal(s.hand, hands.me);
      assert.equal(s.next, hands.next.length);
      assert.equal(s.prev, hands.prev.length);
    }
    assert.equal(hands[s.winner].length, 0);
  }
});
