/* Offline three-player, one-deck Dou Dizhu. Ranks alone identify a move. */
(function (root) {
  'use strict';

  const RANKS = '3456789TJQKA2XY';
  const N = RANKS.length;
  const LABEL = {
    single: '单张', pair: '对子', triple: '三张', bomb: '炸弹', rocket: '王炸',
    tripleSingle: '三带一', triplePair: '三带一对',
    quadSingles: '四带二', quadPairs: '四带两对',
    straight: '顺子', pairs: '连对', plane: '飞机',
    planeSingles: '飞机带单', planePairs: '飞机带对'
  };
  const groupType = ['', 'single', 'pair', 'triple', 'bomb'];
  const runType = ['', 'straight', 'pairs', 'plane'];

  function counts(cards) {
    const bins = new Uint8Array(N);
    for (const rank of cards) bins[RANKS.indexOf(rank)]++;
    return bins;
  }

  function stringOf(bins) {
    let cards = '';
    for (let i = 0; i < N; ++i) if (bins[i]) cards += RANKS[i].repeat(bins[i]);
    return cards;
  }

  function parse(text) {
    if (typeof text !== 'string') throw new Error('请用点数输入手牌');
    const ranks = text.normalize('NFKC').toUpperCase()
      .replace(/小王|小鬼/g, 'X').replace(/大王|大鬼/g, 'Y')
      .replace(/王炸|双王/g, 'XY').replace(/10/g, 'T')
      .replace(/[\s,、;|/·.\-+]/g, '');
    const bins = new Uint8Array(N);
    for (const rank of ranks) {
      const i = RANKS.indexOf(rank);
      if (i < 0) throw new Error('无法识别“' + rank + '”，10 可写 T，小王 X，大王 Y');
      if (++bins[i] > (i >= 13 ? 1 : 4)) {
        throw new Error(display(rank) + (i >= 13 ? '只有 1 张' : '最多 4 张'));
      }
    }
    return stringOf(bins);
  }

  function display(rank) {
    return rank === 'T' ? '10' : rank === 'X' ? '小王' : rank === 'Y' ? '大王' : rank;
  }

  function format(cards) {
    return [...parse(cards)].map(display).join(' ');
  }

  function move(cards, type, highestIndex) {
    return { cards, type, name: LABEL[type], high: highestIndex + 3, size: cards.length };
  }

  function identify(cards) {
    if (!cards || cards.length > 20) return null;
    if (cards === 'XY') return move(cards, 'rocket', 14);
    const groups = [[], [], [], [], []];
    const bins = counts(cards);
    for (let i = 0; i < N; ++i) if (bins[i]) groups[bins[i]].push(i);
    const [, singles, pairs, triples, quads] = groups;
    const n = cards.length;
    if (n <= 4 && groups[n].length) return move(cards, groupType[n], groups[n][0]);
    if (quads.length) {
      if (quads.length === 1 && n === 6) return move(cards, 'quadSingles', quads[0]);
      if (quads.length === 1 && pairs.length === 2 && n === 8) return move(cards, 'quadPairs', quads[0]);
      return null;
    }
    if (triples.length === 1) {
      if (n === 4) return move(cards, 'tripleSingle', triples[0]);
      if (n === 5 && pairs.length) return move(cards, 'triplePair', triples[0]);
      return null;
    }
    const width = triples.length ? 3 : pairs.length ? 2 : 1;
    const run = groups[width];
    const k = run.length;
    const end = run[k - 1];
    if (end >= 12 || end - run[0] + 1 !== k || k < [0, 5, 3, 2][width]) return null;
    if (n === k * width) return move(cards, runType[width], end);
    if (width === 3 && n === 4 * k) return move(cards, 'planeSingles', end);
    if (width === 3 && k === pairs.length && !singles.length) return move(cards, 'planePairs', end);
    return null;
  }

  function classify(text) {
    try { return identify(parse(text)); } catch (_) { return null; }
  }

  function higher(a, b) {
    if (!b) return true;
    if (a.type === b.type) return a.size === b.size && a.high > b.high;
    return a.type === 'rocket' || (a.type === 'bomb' && b.type !== 'rocket');
  }

  function beats(cards, target = '') {
    const a = classify(cards);
    if (!a) return false;
    if (target === '') return true;
    const b = classify(target);
    return !!b && higher(a, b);
  }

  // Generate bodies independently of attachments. A pair may supply two
  // single wings. Pair wings must be distinct, and may never reuse the body.
  function enumerate(hand) {
    const available = counts(hand);
    const take = new Uint8Array(N);
    const result = [];
    function emit(type, high) { result.push(move(stringOf(take), type, high)); }
    function wings(type, high, left, unit, start = 0) {
      if (!left) return emit(type, high);
      for (let i = start; i < N; ++i) {
        if (take[i] || available[i] < unit) continue;
        const max = Math.min(left, unit === 2 ? 1 : Math.min(2, available[i]));
        for (let n = 1; n <= max; ++n) {
          take[i] = n * unit;
          wings(type, high, left - n, unit, i + 1);
        }
        take[i] = 0;
      }
    }
    for (let i = 0; i < N; ++i) {
      for (let n = 1; n <= available[i]; ++n) {
        take[i] = n;
        emit(groupType[n], i);
        if (n === 3 || n === 4) {
          wings(n === 3 ? 'tripleSingle' : 'quadSingles', i, n - 2, 1);
          wings(n === 3 ? 'triplePair' : 'quadPairs', i, n - 2, 2);
        }
      }
      take[i] = 0;
    }
    if (available[13] && available[14]) result.push(move('XY', 'rocket', 14));
    for (let width = 1; width <= 3; ++width) {
      const min = [0, 5, 3, 2][width];
      for (let start = 0; start <= 12 - min; ++start) {
        for (let i = start; i < 12 && available[i] >= width; ++i) {
          take[i] = width;
          const length = i - start + 1;
          if (length < min) continue;
          emit(runType[width], i);
          if (width === 3) {
            if (4 * length <= hand.length) wings('planeSingles', i, length, 1);
            if (5 * length <= hand.length) wings('planePairs', i, length, 2);
          }
        }
        take.fill(0);
      }
    }
    return result;
  }

  function readHand(text) {
    const hand = parse(text);
    if (hand.length > 20) throw new Error('手牌不能超过 20 张');
    return hand;
  }

  function readTarget(text) {
    const cards = parse(text);
    const target = identify(cards);
    if (cards && !target) throw new Error('待跟牌的牌型不合法');
    return target;
  }

  function moves(hand, target = '') {
    const goal = readTarget(target);
    return enumerate(readHand(hand)).filter(m => higher(m, goal)).map(m => m.cards);
  }

  // Encode subhands in mixed radix using each rank's initial count + 1.
  // Every partition has one move containing the pivot rank. Branch only on
  // those moves, visiting scarce ranks first and memoizing shared residues.
  function partitions(hand, options) {
    const bins = counts(hand);
    const stride = [];
    const active = [];
    const byRank = Array.from({ length: N }, () => []);
    const memo = new Map([[0, 0]]);
    let scale = 1;
    for (let i = 0; i < N; ++i) {
      stride[i] = scale;
      scale *= bins[i] + 1;
      if (bins[i]) active.push(i);
    }
    const all = scale - 1;
    for (const m of options) {
      m.need = counts(m.cards);
      m.key = 0;
      m.ranks = active.filter(i => m.need[i] > 0);
      for (const i of m.ranks) {
        byRank[i].push(m);
        m.key += stride[i] * m.need[i];
      }
      memo.set(m.key, 1);
    }
    active.sort((a, b) => byRank[a].length - byRank[b].length);
    for (const list of byRank) list.sort((a, b) => b.size - a.size);
    function apply(m, direction) {
      for (const i of m.ranks) bins[i] += direction * m.need[i];
    }
    let budget = 300000;
    function solve(key) {
      if (memo.has(key)) return memo.get(key);
      let best = 0, pivot;
      for (const i of active) if (bins[i]) {
        if (pivot === undefined) pivot = i;
        ++best; // Feasible fallback: one group per rank.
      }
      if (bins[13] && bins[14]) --best;
      if (best > 2) {
        search: for (const m of byRank[pivot]) {
          if (--budget < 0) break;
          for (const i of m.ranks) if (m.need[i] > bins[i]) continue search;
          apply(m, -1);
          best = Math.min(best, 1 + solve(key - m.key));
          apply(m, 1);
          if (best === 2) break;
        }
      }
      memo.set(key, best);
      return best;
    }
    const full = solve(all);
    return function remaining(m) {
      if (!m) return full;
      apply(m, -1);
      const turns = solve(all - m.key);
      apply(m, 1);
      return turns;
    };
  }

  function choose(n, k) {
    if (k > n) return 0;
    let value = 1;
    for (let i = 1; i <= Math.min(k, n - k); ++i) value = value * (n - i + 1) / i;
    return value;
  }

  function subtract(hand, cards) {
    const rest = counts(hand);
    for (const c of cards) rest[RANKS.indexOf(c)]--;
    return stringOf(rest);
  }

  // In small endings evaluate each feasible hidden deal under optimal team
  // play. Weight by physical-card combinations, not rank-string frequency.
  // Never score a partial sample if the shared node budget is exceeded.
  function endings(hand, choices, target, leader, landlord, unknown, next, prev) {
    const pool = unknown.reduce((a, b) => a + b, 0);
    const total = choose(pool, next) * choose(pool - next, prev);
    if (hand.length + next + prev > 10 || total > 3000 || choices.length === 1 ||
        choices.some(m => m && m.size === hand.length)) return null;
    const cache = new Map(), table = new Map();
    const side = [0, 1, 2].map(i => (i === landlord) === (landlord === 0));
    const weights = choices.map(() => 0);
    let budget = 18000;
    const limit = {};
    let hands;
    function after(turn, owner, last, m) {
      const nextTurn = (turn + 1) % 3;
      if (!m) return wins(nextTurn, owner, last);
      if (m.size === hands[turn].length) return side[turn];
      const saved = hands[turn];
      hands[turn] = subtract(saved, m.cards);
      const value = wins(nextTurn, turn, m);
      hands[turn] = saved;
      return value;
    }
    function wins(turn, owner, last) {
      if (--budget < 0) throw limit;
      if (owner === turn) last = null;
      const key = hands.join('/') + ':' + turn + owner + (last ? last.cards : '');
      if (table.has(key)) return table.get(key);
      const cards = hands[turn];
      if (!cache.has(cards)) cache.set(cards, enumerate(cards).sort((a, b) => b.size - a.size));
      const want = side[turn];
      const actions = cache.get(cards);
      if (actions[0].size === cards.length && higher(actions[0], last)) return want;
      let result = !want;
      if (last && after(turn, owner, last, null) === want) result = want;
      else for (const action of actions) {
        if (higher(action, last) && after(turn, owner, last, action) === want) {
          result = want;
          break;
        }
      }
      table.set(key, result);
      return result;
    }
    function deal(i, a, b, weight) {
      if (a.length === next && b.length === prev) {
        hands = [hand, a, b];
        choices.forEach((m, j) => { if (after(0, leader, target, m)) weights[j] += weight; });
        return;
      }
      if (i === N) return;
      const n = unknown[i];
      for (let x = 0; x <= Math.min(n, next - a.length); ++x) {
        for (let y = 0; y <= Math.min(n - x, prev - b.length); ++y) {
          deal(i + 1, a + RANKS[i].repeat(x), b + RANKS[i].repeat(y),
            weight * choose(n, x) * choose(n - x, y));
        }
      }
    }
    try { deal(0, '', '', 1); } catch (e) { if (e === limit) return null; throw e; }
    return weights;
  }

  function readState({ hand: rawHand, target: rawTarget = '', played = '',
    landlord = 'me', leader = 'prev', next, prev }) {
    const seats = ['me', 'next', 'prev'];
    if (!seats.includes(landlord)) throw new Error('请选择地主');
    const hand = readHand(rawHand);
    if (!hand) throw new Error('请先输入手牌');
    const target = readTarget(rawTarget);
    if (target && !['next', 'prev'].includes(leader)) throw new Error('请选择待跟牌来自哪一家');
    const known = parse(played) || (target ? target.cards : '');
    if (target) {
      const history = counts(known), table = counts(target.cards);
      if (table.some((n, i) => n > history[i])) throw new Error('已出牌中缺少待跟牌');
    }
    const used = counts(parse(hand + known));
    const unknown = used.map((n, i) => (i < 13 ? 4 : 1) - n);
    const left = [hand.length, Number(next == null ? (landlord === 'next' ? 20 : 17) : next),
      Number(prev == null ? (landlord === 'prev' ? 20 : 17) : prev)];
    for (let i = 0; i < 3; ++i) {
      const max = seats[i] === landlord ? 20 : 17;
      if (!Number.isInteger(left[i]) || left[i] < 1 || left[i] > max) {
        throw new Error(['我的', '下家', '上家'][i] + '余牌应为 1 至 ' + max + ' 张');
      }
    }
    if (left[1] + left[2] > 54 - hand.length - known.length) {
      throw new Error('手牌、已出牌和两家余牌总数超过 54 张');
    }
    return { hand, target, landlord: seats.indexOf(landlord), leader: seats.indexOf(leader),
      unknown, left };
  }

  // Upper bound on an opponent's response. For complex shapes we assume a
  // reply is possible whenever the body is possible, without relying on wings.
  function canReply(m, unknown, count) {
    if (m.type === 'rocket') return false;
    if (count >= 2 && unknown[13] && unknown[14]) return true;
    if (count >= 4 && unknown.some((n, i) => n === 4 && (m.type !== 'bomb' || i + 3 > m.high))) {
      return true;
    }
    if (m.type === 'bomb' || count < m.size) return false;
    const need = m.need || counts(m.cards);
    const width = Math.max(...need);
    const isRun = ['straight', 'pairs', 'plane', 'planeSingles', 'planePairs'].includes(m.type);
    const length = isRun ? need.filter(n => n === width).length : 1;
    for (let end = m.high - 2; end < (isRun ? 12 : N); ++end) {
      let run = 0;
      while (run < length && unknown[end - run] >= width) ++run;
      if (run === length) return true;
    }
    return false;
  }

  // Probability of being beaten immediately by a one-group opponent with
  // exactly 1, 2 or 3 cards left, assuming the unseen cards are exchangeable.
  function finishRisk(m, unknown) {
    const n = m.size;
    if (n > 3) return 0;
    const pool = unknown.reduce((a, b) => a + b, 0);
    let ways = 0;
    for (let i = m.high - 2; i < N; ++i) ways += choose(unknown[i], n);
    if (n === 2 && unknown[13] && unknown[14]) ++ways;
    return ways / choose(pool, n);
  }

  function suggest(input) {
    const { hand, target, landlord, leader, left, unknown } = readState(input);
    const all = enumerate(hand);
    const choices = all.filter(m => higher(m, target));
    const lowestReply = target && choices.reduce((low, m) =>
      m.type === target.type ? Math.min(low, m.high) : low, Infinity);
    if (target) choices.push(null);
    const remaining = partitions(hand, all);
    const held = counts(hand);
    const ally = landlord === 0 ? 0 : 3 - landlord;
    const enemies = landlord === 0 ? [1, 2] : [landlord];
    const danger = Math.min(...enemies.map(i => left[i]));
    const friendLeads = target && leader === ally;
    const teamSafe = friendLeads && (leader === 1 || left[landlord] > 2 || target.size > left[landlord]);
    const friendCanFinish = friendLeads && left[ally] === 1 &&
      (leader === 1 || !canReply(target, unknown, left[landlord]));
    const urgent = target && !friendLeads && left[leader] <= 2;
    const winWeights = endings(hand, choices, target, leader, landlord, unknown, left[1], left[2]);
    function rank(m, index) {
      const turns = remaining(m);
      const result = { cards: m ? m.cards : '', name: m ? m.name : '不出', turns };
      let reason, score = -28 * turns;
      if (!m) {
        score += friendLeads ? (teamSafe ? 90 : 26) : 13;
        if (urgent) score -= 115;
        // If the only other player has passed or is on the leading side,
        // either opponent can end the game by giving the one-card leader a free lead.
        const losesLead = !friendLeads && left[leader] === 1 && (leader === 1 || landlord === 0);
        if (losesLead) score -= 5000;
        if (leader === 2 && ally !== 1 && left[1] === target.size) {
          score -= 175 * finishRisk(target, unknown);
        }
        if (choices.length === 1) reason = '手中没有能压过这手牌的组合';
        else if (friendCanFinish) {
          score += 3000;
          reason = '让只剩 1 张牌的队友直接领出收尾';
        } else if (losesLead) reason = '过牌后对手可直接出完最后一张牌';
        else if (friendLeads) reason = '队友暂时领先，保留自己的强牌';
        else reason = '保留现有组合，等下一轮再争牌权';
      } else if (m.size === hand.length) {
        score = 10000;
        reason = '手牌可一次出完，直接获胜';
      } else {
        const power = m.type === 'bomb' || m.type === 'rocket';
        const splitBomb = m.ranks.some(i => held[i] === 4 && m.need[i] !== 4);
        const splitRocket = held[13] && held[14] && m.need[13] !== m.need[14];
        const safe = !enemies.some(i => canReply(m, unknown, left[i]));
        const atRisk = enemies.filter(i => left[i] === m.size).length;
        const feed = !target && ally === 1 && left[ally] === m.size && m.size <= 2;
        const risk = atRisk && !safe ? finishRisk(m, unknown) : 0;
        score += 1.3 * m.size - 0.75 * m.high;
        if (m.high >= 15) score -= (m.high - 14) * 4;
        if (power) score -= m.type === 'rocket' ? 45 : 36;
        if (splitBomb) score -= 38;
        if (splitRocket) score -= 32;
        if (turns === 1) score += 26;
        if (safe) score += turns <= 2 ? 18 : 3;
        if (feed) score += Math.max(0, 60 - 4 * m.high);
        if (danger <= 2) {
          if (!atRisk && m.size > danger) score += 12;
          if (safe) score += 15;
          if (target && !friendLeads && m.size === 1) score += m.high * 0.7;
        }
        score -= 175 * risk;
        if (safe && turns === 1) {
          score += 2000;
          reason = '对手无法压过，取回牌权后可一次出完';
        } else if (feed && m.high <= 9) {
          reason = '下家是队友，出小牌方便队友接手收尾';
        } else if (turns === 1) {
          reason = '余牌组成一手，拿回牌权就能出完';
        } else if (urgent && power) {
          reason = '对手仅余 ' + left[leader] + ' 张，用' + m.name + '争回牌权';
        } else if (danger === 1 && m.size > 1) {
          reason = '对手只剩 1 张，避免送出单张';
        } else if (danger === 1 && m.size === 1 && m.high >= 10) {
          reason = '对手只剩 1 张，用较大的单张防守';
        } else if (urgent) {
          reason = '对手仅余 ' + left[leader] + ' 张，优先夺回牌权';
        } else if (turns >= remaining(null)) {
          reason = '拆开现有组合争取牌权，余牌约 ' + turns + ' 手';
        } else if (m.size >= 5) {
          reason = '集中出掉 ' + m.size + ' 张，余牌约 ' + turns + ' 手';
        } else if (target && m.type === target.type && m.high === lowestReply) {
          reason = '用最小的' + m.name + '跟牌，余牌约 ' + turns + ' 手';
        } else if (target) {
          reason = '压过桌面牌，余牌约 ' + turns + ' 手';
        } else {
          reason = '先处理' + m.name + '，余牌约 ' + turns + ' 手';
        }
      }
      if (winWeights && turns > 0 && score < 1000) {
        reason = '已枚举可能的残局分牌。' + reason;
      }
      return { ...result, reason, score, wins: winWeights ? winWeights[index] : 0 };
    }
    return choices.map(rank)
      .sort((a, b) => b.wins - a.wins || b.score - a.score || a.turns - b.turns)
      .slice(0, 3).map(({ score, wins, ...result }) => result);
  }

  const api = Object.freeze({ parse, format, classify, beats, moves, suggest });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DDZ = api;
})(typeof window !== 'undefined' ? window : globalThis);
