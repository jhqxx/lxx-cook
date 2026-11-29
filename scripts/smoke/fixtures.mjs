/**
 * 冒烟夹具：按「今天」生成相对日期，落到临时数据文件，绝不改写仓库里的种子。
 * 这样用例不依赖宿主机日期，也不会把 apps/api/data/inventory.json 写成脏数据。
 */

const SHANGHAI = 'Asia/Shanghai';

/** 返回 Asia/Shanghai 的 YYYY-MM-DD；与 apps/api 的 todayInShanghai 同口径。 */
export function todayInShanghai(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const values = Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

/** 日期加减天数，输入输出都是 YYYY-MM-DD，用 UTC 运算避免夏令时。 */
export function addDays(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  const base = Date.UTC(year, month - 1, day);
  const next = new Date(base + days * 86_400_000);
  return next.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/**
 * 夹具刻意覆盖四种 expiryStatus + 一条 quantity=0 的墓碑：
 * 过期、临期、正常（两条，用 addedOn 区分同组顺序）、无到期日、以及不应出现在列表里的 0 数量。
 * 名称沿用种子食材，便于和真实页面/文档对照。
 */
export function buildInventoryFixture(now = new Date()) {
  const today = todayInShanghai(now);

  const items = [
    {
      id: 'inv_milk',
      ingredient: { id: 'ing_milk', name: '牛奶', category: 'other' },
      quantity: 1,
      unit: '盒',
      location: 'fridge',
      addedOn: addDays(today, -3),
      expiresOn: addDays(today, -1),
      note: '早餐喝',
      updatedAt: `${addDays(today, -3)}T19:40:00+08:00`,
    },
    {
      id: 'inv_tomato',
      ingredient: { id: 'ing_tomato', name: '番茄', category: 'vegetable' },
      quantity: 6,
      unit: '个',
      location: 'fridge',
      addedOn: addDays(today, -5),
      expiresOn: addDays(today, 1),
      note: '番茄炒蛋用',
      updatedAt: `${addDays(today, -5)}T09:30:00+08:00`,
    },
    {
      id: 'inv_egg',
      ingredient: { id: 'ing_egg', name: '鸡蛋', category: 'meat_egg' },
      quantity: 12,
      unit: '枚',
      location: 'fridge',
      addedOn: addDays(today, -2),
      expiresOn: addDays(today, 10),
      note: '冒烟夹具：鸡蛋',
      updatedAt: `${addDays(today, -2)}T08:15:00+08:00`,
    },
    {
      id: 'inv_dumpling',
      ingredient: { id: 'ing_dumpling', name: '速冻饺子', category: 'staple' },
      quantity: 1.5,
      unit: '袋',
      location: 'freezer',
      addedOn: addDays(today, -7),
      expiresOn: addDays(today, 20),
      note: '',
      updatedAt: `${addDays(today, -7)}T21:10:00+08:00`,
    },
    {
      id: 'inv_rice',
      ingredient: { id: 'ing_rice', name: '大米', category: 'staple' },
      quantity: 5,
      unit: '斤',
      location: 'pantry',
      addedOn: addDays(today, -10),
      expiresOn: null,
      note: '开封后密封',
      updatedAt: `${addDays(today, -10)}T10:05:00+08:00`,
    },
    {
      id: 'inv_empty',
      ingredient: { id: 'ing_empty', name: '空牛奶盒', category: 'other' },
      quantity: 0,
      unit: '盒',
      location: 'fridge',
      addedOn: addDays(today, -4),
      expiresOn: addDays(today, 30),
      note: '已清零，不应出现在列表',
      updatedAt: `${addDays(today, -4)}T12:00:00+08:00`,
    },
  ];

  return {
    today,
    items,
    /** 在库（quantity>0），按契约排序：expired → soon → fresh → none，同组 addedOn 倒序。 */
    inStockIds: ['inv_milk', 'inv_tomato', 'inv_egg', 'inv_dumpling', 'inv_rice'],
    hiddenId: 'inv_empty',
    expected: {
      totalInStock: 5,
      filteredCount: 5,
    },
  };
}
