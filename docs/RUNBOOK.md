# 李笑笑厨房 · 运维手册（Runbook v0.1）

| 项 | 内容 |
|---|---|
| 文档 | `docs/RUNBOOK.md` |
| 版本 | v0.1 |
| 状态 | 待评审 |
| 作者 | 诸小运（运维） |
| 依据 | `docs/PRD.md` v0.1、`docs/ARCHITECTURE.md` v0.1（ADR-001、第 8.4/8.5/9 节） |
| 日期 | 2026-11-28 |

**适用形态**：一个 Node.js 进程，同时提供 `/api/v1` 与前端静态文件；全部业务数据落在一个 SQLite 文件（WAL 模式）里。没有独立数据库进程、没有容器编排、没有多副本。

> **重要前提**：截至本版，仓库里还只有文档，没有 `apps/`、`package.json` 和脚本。本文命令按 ARCHITECTURE 约定的目录与启动方式编写；代码落地后，**以根 `package.json` 的 scripts 为准复核一遍**。文中的脚本契约（`build`、`start`）是对实现的硬要求，缺一个就应中止部署，而不是临时拼命令。

---

## 0. 怎么用这份手册

### 0.1 影响标注

每条命令前都标了影响范围，按最坏情况理解：

| 标注 | 含义 | 执行前要做什么 |
|---|---|---|
| `[只读]` | 只读文件、接口或数据库，不改状态 | 可直接执行 |
| `[本机写]` | 写日志、备份、临时文件或构建产物，不影响在跑的服务 | 确认磁盘空间 |
| `[停机]` | 服务不可用，通常 1～3 分钟 | 避开做饭高峰；先备份 |
| `[数据覆盖]` | 会替换或删除数据库文件，不可逆 | 必须先做安全备份并二次确认路径 |
| `[外网]` | 访问网络（拉代码、装依赖） | 确认代理与供应链来源 |

### 0.2 开工前先固定变量

以下命令都在仓库根目录执行。**除 `cd` 那一行外，其余可原样复制。**

```bash
cd /path/to/lxx-cook          # ← 唯一需要按实际路径修改的一行
export APP_DIR="$(pwd)"
export DATA_DIR="$APP_DIR/data"
export BACKUP_DIR="$APP_DIR/backups"
export DB="$DATA_DIR/lxx-cook.sqlite"
export PORT=3000
export BASE_URL="http://127.0.0.1:$PORT"
mkdir -p "$DATA_DIR" "$BACKUP_DIR"
chmod 700 "$DATA_DIR" "$BACKUP_DIR"
printf 'APP_DIR=%s\nDB=%s\nBASE_URL=%s\n' "$APP_DIR" "$DB" "$BASE_URL"
```

**影响**：`[本机写]`，只创建 `data/`、`backups/` 两个目录，不改业务数据。

变量契约（实现里的 `config.ts` 必须按这套名字读取；不一致时改本节并同步 `.env`）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `LXXCOOK_HOST` | `127.0.0.1` | 监听地址；v0.1 禁止改成 `0.0.0.0` |
| `LXXCOOK_PORT` | `3000` | HTTP 端口 |
| `LXXCOOK_DB_PATH` | `./data/lxx-cook.sqlite` | SQLite 文件，相对路径基于工作目录 |
| `TZ` | `Asia/Shanghai` | 业务「今天」的时区；不跟随设备时区 |
| `LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |

### 0.3 三条铁律

1. **同一时刻只允许一个进程写这个库。** SQLite 是单写者，起两个实例不会变快，只会 `SQLITE_BUSY` 和锁文件混乱。
2. **备份不许 `cp` 正在写入的 `.sqlite`。** 必须用 SQLite 在线备份（`.backup` / `VACUUM INTO`），否则可能拿到撕裂的快照。
3. **迁移只前进。** 一旦新版本跑过迁移，回滚旧代码前必须恢复迁移前的备份；不要手工改 `schema_migration`。

---

## 1. 首次部署

目标：从一台干净的机器，到 `GET /health` 返回 `ok`，并确认数据落在预期文件里。

### 1.1 前置检查

先把仓库放到部署目录（`git clone <repo> "$APP_DIR"` 或解压发布包），让 0.2 的 `cd` 指到该目录。**影响**：`[只读]`。

```bash
node -v
corepack --version
sqlite3 --version
git -C "$APP_DIR" rev-parse --short HEAD
df -h "$APP_DIR"
```

要求：

- Node.js **LTS（建议 22.x）**；`node -v` 与后续升级保持一致，避免原生模块 ABI 不匹配。
- `sqlite3` CLI ≥ 3.27（`VACUUM INTO` 需要 3.27+；`.backup` 更早就有）。没有就装：macOS `brew install sqlite`，Debian/Ubuntu `sudo apt-get install -y sqlite3`。
- 磁盘至少留 **2 GB** 余量（构建依赖 + 备份轮转）。

如果 `pnpm` 还没有：

```bash
corepack enable
corepack prepare pnpm@9 --activate   # 若 package.json 已声明 packageManager，以它为准
pnpm -v
```

**影响**：`[本机写]`，只影响当前用户的 Node 工具链。

### 1.2 安装依赖与构建

**影响**：`[外网]` + `[本机写]`，写 `node_modules/`、`dist/`，不影响在跑的服务。建议在停机窗口做，因为构建会短暂占 CPU。

```bash
cd "$APP_DIR"
pnpm install --frozen-lockfile
pnpm build
```

`--frozen-lockfile` 要求仓库里有 `pnpm-lock.yaml`；没有就说明构建产物不完整，先让开发补锁文件，不要用 `pnpm install` 临时生成。

校验脚本契约（缺 `start` 或 `build` 直接停，不要往下走）：

```bash
node -e '
const p = require("./package.json");
const missing = ["build", "start"].filter(s => !p.scripts || !p.scripts[s]);
if (missing.length) { console.error("缺少 scripts: " + missing.join(", ")); process.exit(1); }
console.log("scripts ok:", p.scripts.start);
'
```

**影响**：`[只读]`。

### 1.3 写环境文件

**影响**：`[本机写]`，只在仓库根创建 `.env`（已被 `.gitignore` 覆盖，不会提交）。

```bash
cd "$APP_DIR"
umask 077
cat > .env <<'EOF'
NODE_ENV=production
LXXCOOK_HOST=127.0.0.1
LXXCOOK_PORT=3000
LXXCOOK_DB_PATH=./data/lxx-cook.sqlite
TZ=Asia/Shanghai
LOG_LEVEL=info
EOF
chmod 600 .env
```

当前仓库的 `.gitignore` 还没有覆盖 `data/` 和 `*.sqlite*`（只有 `.env`、`node_modules/` 等）。先写**本地 exclude** 兜底，不会产生 Git diff；长期修复应把同样的规则补进 `.gitignore` 并提交：

```bash
cd "$APP_DIR"
for rule in 'data/' 'backups/' '*.sqlite*'; do
  grep -qxF "$rule" .git/info/exclude || printf '%s\n' "$rule" >> .git/info/exclude
done
git check-ignore -v .env data/lxx-cook.sqlite
```

**影响**：`[本机写]`，只改 `.git/info/exclude`。期望两条都命中；`data/` 若未命中，先停下补规则再启动。

### 1.4 首次启动（前台，验证用）

**影响**：`[停机]`（仅首次，尚无流量）。前台运行，`Ctrl-C` 优雅退出。

```bash
cd "$APP_DIR"
set -a; . ./.env; set +a
pnpm start
```

启动顺序由应用保证：校验数据目录 → 打开 SQLite（WAL、`busy_timeout`、外键）→ 在事务里跑迁移（失败即退出）→ 校验并幂等导入种子 → 监听端口。

看到监听日志后，另开一个终端做 1.5 的验收；通过后回前台按 `Ctrl-C`，再装成服务。

### 1.5 首次验收

**影响**：`[只读]`。

```bash
curl -sS -o /tmp/lxx-health.json -w 'HTTP %{http_code}\n' "$BASE_URL/health"
cat /tmp/lxx-health.json
```

期望：HTTP `200`，`status` 为 `ok`，`db` 为 `ok`，`schemaVersion`、`seedVersion` 均非空。

```bash
curl -fsS "$BASE_URL/api/v1/inventory?limit=1" | jq '{totalInStock, filteredCount}'
curl -fsS "$BASE_URL/api/v1/recommendations?limit=1" | jq '.items | length'
curl -fsS "$BASE_URL/api/v1/menus/$(TZ=Asia/Shanghai date +%F)" | jq 'keys'
curl -fsS -o /dev/null -w '静态首页 HTTP %{http_code}\n' "$BASE_URL/"
```

期望：库存返回数字；推荐至少 1 条（种子导入成功）；菜单返回日期结构；首页 `200`。

核对数据文件与库内版本：

```bash
ls -l "$DB" "$DB-wal" "$DB-shm" 2>/dev/null
sqlite3 "$DB" "PRAGMA journal_mode; SELECT MAX(version) FROM schema_migration; SELECT seed_key, version FROM seed_meta ORDER BY seed_key;"
```

期望：`wal`；迁移版本为当前发布版本；种子表有记录。

> `foreign_keys` 是「每连接」开关，用 `sqlite3` CLI 另开连接查会显示 `0`，不代表应用连接没开；要验证请看应用启动日志或集成测试。

### 1.6 装成常驻服务（Linux systemd）

**影响**：`[本机写]` + `[停机]`，创建系统服务并接管进程。需要 sudo。

单用户本机应用，直接用当前用户跑，不需要 root 或专用账号；`$APP_DIR` 来自 0.2，必须是绝对路径。先确认 `pnpm` 绝对路径（systemd 的 PATH 很短，找不到会报 `203/EXEC`）：

```bash
command -v pnpm
id -un; id -gn
```

写 unit（路径和用户在这里一次性展开，复制即可）：

```bash
PNPM_BIN="$(command -v pnpm)"
NODE_BIN="$(command -v node)"
sudo tee /etc/systemd/system/lxx-cook.service >/dev/null <<EOF
[Unit]
Description=LxxCook (single Node process + SQLite)
After=network.target

[Service]
Type=simple
User=$USER
Group=$(id -gn)
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
Environment=PATH=$(dirname "$NODE_BIN"):$(dirname "$PNPM_BIN"):/usr/local/bin:/usr/bin:/bin
ExecStart=/bin/bash -lc 'exec pnpm start'
Restart=on-failure
RestartSec=3
TimeoutStopSec=30
KillSignal=SIGTERM
NoNewPrivileges=true
PrivateTmp=true
ReadWritePaths=$APP_DIR/data $APP_DIR/backups
UMask=0077

[Install]
WantedBy=multi-user.target
EOF
```

**影响**：`[本机写]`，只新增 `/etc/systemd/system/lxx-cook.service`，不改现有服务。回滚：`sudo rm /etc/systemd/system/lxx-cook.service && sudo systemctl daemon-reload`。

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now lxx-cook
sudo systemctl status lxx-cook --no-pager
```

**影响**：`[停机]`，首次拉起服务；若 3000 已被占用会启动失败，见第 6 节。

### 1.7 macOS 常驻（可选）

**影响**：`[本机写]`，写 `~/Library/LaunchAgents`，只影响当前用户。

```bash
cat > "$HOME/Library/LaunchAgents/com.lxxcook.app.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.lxxcook.app</string>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>ProgramArguments</key><array><string>$(command -v pnpm)</string><string>start</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$APP_DIR/data/lxx-cook.out.log</string>
  <key>StandardErrorPath</key><string>$APP_DIR/data/lxx-cook.err.log</string>
  <key>EnvironmentVariables</key><dict>
    <key>TZ</key><string>Asia/Shanghai</string>
    <key>PATH</key><string>$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin</string>
  </dict>
</dict></plist>
EOF
launchctl unload "$HOME/Library/LaunchAgents/com.lxxcook.app.plist" 2>/dev/null || true
launchctl load "$HOME/Library/LaunchAgents/com.lxxcook.app.plist"
```

**影响**：`[停机]`，重载当前用户的服务定义。停止：`launchctl unload "$HOME/Library/LaunchAgents/com.lxxcook.app.plist"`。

---

## 2. 启动与停止

### 2.1 日常启动 / 停止（systemd）

**影响**：`[停机]`，停止期间页面与 API 均不可用，通常 < 5 秒。

```bash
sudo systemctl start lxx-cook
sudo systemctl stop lxx-cook
sudo systemctl restart lxx-cook
systemctl is-active lxx-cook
```

停止后确认端口确实释放（输出为空才算停干净）：

```bash
lsof -nP -iTCP:$PORT -sTCP:LISTEN
```

**影响**：`[只读]`。

### 2.2 优雅停止与强制停止

应用收到 `SIGTERM` 后应停止接收新请求、等在途请求结束、关闭 SQLite 连接再退出。systemd 已配置 `KillSignal=SIGTERM` + `TimeoutStopSec=30`，优先用 `systemctl stop`。

只有进程卡死（30 秒不退）才强制：

```bash
sudo systemctl kill -s SIGKILL lxx-cook
```

**影响**：`[停机]` + 可能丢失未提交事务（已提交事务在 WAL 中安全）。强制后下一次启动前建议做一次完整性检查：

```bash
sqlite3 "$DB" "PRAGMA quick_check;"
```

**影响**：`[只读]`，只读检查，期望 `ok`。

### 2.3 前台调试启动

**影响**：`[停机]`，会与 systemd 实例抢端口，必须先 `systemctl stop`。

```bash
cd "$APP_DIR"
set -a; . ./.env; set +a
pnpm start
```

日志直接打到终端；`Ctrl-C` 退出。不要用 `nohup` 长期跑，重启机器就没了，也没有日志轮转。

### 2.4 日志

**影响**：`[只读]`。

```bash
sudo journalctl -u lxx-cook -n 200 --no-pager
sudo journalctl -u lxx-cook -f
sudo journalctl -u lxx-cook --since "1 hour ago" -p warning --no-pager
```

日志是结构化 JSON（时间、级别、`requestId`、方法、路径、状态码、耗时；错误带 `code`）。排障时优先按 `requestId` 串一次请求。

---

## 3. 备份与恢复

### 3.1 备份什么、放在哪

| 对象 | 是否备份 | 说明 |
|---|---|---|
| `data/lxx-cook.sqlite` | **必须** | 库存、菜单、账本、迁移/种子版本全在这里 |
| `-wal` / `-shm` | 不单独备份 | 由 `.backup` 自动合并；恢复时先清掉旧文件 |
| `.env` | **单独备份** | 含端口/路径等配置；不入库、不进公共云盘 |
| `apps/api/seed/*.json`、`migrations/` | 不需要 | 在 Git 里，跟代码版本走 |
| 日志 | 按需 | 只排障用，不是恢复依据 |

备份目录默认 `./backups/`，权限 `700`；备份文件含个人饮食数据，**不要放公共网盘**，外送用加密磁盘或加密压缩包。

### 3.2 在线一致性备份（服务不停）

使用 SQLite 的在线备份 API：`.backup` 会处理 WAL 中已提交但尚未 checkpoint 的数据，得到一致快照。**不要在服务运行时直接 `cp` 数据库文件。**

**影响**：`[本机写]`，只读源库、写备份文件，不阻塞业务写入（可能有极短读锁）。

```bash
cd "$APP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
TARGET="$BACKUP_DIR/lxx-cook-$STAMP.sqlite"
sqlite3 "$DB" ".backup '$TARGET.tmp'"
sqlite3 "$TARGET.tmp" "PRAGMA integrity_check;"
mv "$TARGET.tmp" "$TARGET"
chmod 600 "$TARGET"
ls -lh "$TARGET"
```

判定：`PRAGMA integrity_check` 必须输出 `ok`；不是 `ok` 就删掉这个备份重做，绝不能拿它恢复。

等价的单命令写法（SQLite ≥ 3.27，备份过程同样一致）：

```bash
sqlite3 "$DB" "VACUUM INTO '$BACKUP_DIR/lxx-cook-$(date +%Y%m%d-%H%M%S).sqlite'"
```

**影响**：`[本机写]`。`VACUUM INTO` 会重写一遍数据库，数据量大时更慢，但产物更紧凑。

校验备份可用（不只看文件存在）：

```bash
LATEST="$(ls -1t "$BACKUP_DIR"/lxx-cook-*.sqlite | head -n1)"
sqlite3 "$LATEST" "PRAGMA integrity_check; SELECT MAX(version) FROM schema_migration; SELECT COUNT(*) FROM inventory_item;"
```

**影响**：`[只读]`。确认版本号与当前发布一致、库存行数非负。

### 3.3 保留策略与轮转

至少保留最近 **7 份**，建议「7 日 + 每月 1 份」。删除只删备份，不碰 `data/`。

**影响**：`[本机写]`，删除第 8 份及更早的备份，不可逆。

```bash
ls -1t "$BACKUP_DIR"/lxx-cook-*.sqlite 2>/dev/null | tail -n +8 | while IFS= read -r f; do
  rm -f -- "$f"
done
ls -1t "$BACKUP_DIR"/lxx-cook-*.sqlite | head -n 10
```

外送副本（换成实际挂载点；先确认目标盘已加密）：

```bash
rsync -a --delete "$BACKUP_DIR"/ /Volumes/LxxBackup/lxx-cook/
```

**影响**：`[本机写]` + 写外部磁盘；`--delete` 会让目标盘与源目录完全一致，**执行前确认目标路径**。

### 3.4 冷备份（服务已停）

**影响**：`[停机]`，适合迁移/换机前做一次「干净」快照。

```bash
sudo systemctl stop lxx-cook
sqlite3 "$DB" "PRAGMA wal_checkpoint(TRUNCATE);"
STAMP="$(date +%Y%m%d-%H%M%S)"
sqlite3 "$DB" ".backup '$BACKUP_DIR/lxx-cook-cold-$STAMP.sqlite'"
sqlite3 "$BACKUP_DIR/lxx-cook-cold-$STAMP.sqlite" "PRAGMA integrity_check;"
sudo systemctl start lxx-cook
```

**影响**：`[停机]` + `[本机写]`。`wal_checkpoint(TRUNCATE)` 在有长读事务时可能返回 busy，这不影响 `.backup` 的一致性；看输出第一列是否为 `0`。

### 3.5 恢复（会覆盖当前数据）

适用：数据损坏、误删、升级失败回滚。**先停服务，再恢复；恢复前一定先备份当前库。**

**影响**：`[停机]` + `[数据覆盖]`。恢复点之后的所有变更会丢失。

```bash
cd "$APP_DIR"
sudo systemctl stop lxx-cook

# 1) 选恢复点（默认最新，可改成指定文件）
RESTORE_FROM="$(ls -1t "$BACKUP_DIR"/lxx-cook-*.sqlite | head -n1)"
echo "恢复源: $RESTORE_FROM"
sqlite3 "$RESTORE_FROM" "PRAGMA integrity_check;"

# 2) 人工确认，防止路径错
read -r -p "确认覆盖 $DB ？输入 RESTORE 继续: " ans
[ "$ans" = "RESTORE" ] || { echo "已取消"; exit 1; }

# 3) 先给现状留退路
SAFETY="$BACKUP_DIR/pre-restore-$(date +%Y%m%d-%H%M%S).sqlite"
sqlite3 "$DB" ".backup '$SAFETY'"

# 4) 清掉主库与 WAL/SHM，再放入备份
rm -f -- "$DB" "$DB-wal" "$DB-shm"
install -m 600 "$RESTORE_FROM" "$DB"
# 若服务以专用用户运行，恢复后把属主改回去（当前用户运行则不需要）：
# sudo chown <service-user>:<service-group> "$DB"

sudo systemctl start lxx-cook
```

**影响**：`[数据覆盖]`。第 4 步的 `rm` 前必须确认 `DB` 展开为预期的绝对路径；建议先 `printf '%s\n' "$DB"`。

恢复后验收：

```bash
sleep 2
curl -sS -o /tmp/lxx-health.json -w 'HTTP %{http_code}\n' "$BASE_URL/health"
cat /tmp/lxx-health.json
sqlite3 "$DB" "PRAGMA integrity_check; SELECT MAX(version) FROM schema_migration;"
curl -fsS "$BASE_URL/api/v1/inventory?limit=5" | jq '{totalInStock, names: [.items[].ingredientName]}'
```

**影响**：`[只读]`。期望健康 `200/ok`、完整性 `ok`、库存条数与恢复点一致。

**回滚本次恢复**：恢复前生成的 `pre-restore-*.sqlite` 就是退路，按本节再恢复一次即可。

### 3.6 换机迁移

1. 旧机按 3.4 做冷备份，`scp` 到新机 `backups/`。
2. 新机按第 1 节装依赖、构建、写 `.env`，但**先不要启动**。
3. 按 3.5 把备份放到 `data/lxx-cook.sqlite`（新机无旧库时跳过安全备份）。
4. 启动并做 1.5 验收；确认库存、菜单、推荐结果与旧机一致后再下线旧机。

**影响**：`[停机]`（旧机）+ `[数据覆盖]`（新机）。

---

## 4. 升级与回滚

### 4.1 升级前（必做）

**影响**：`[只读]` + `[本机写]`（备份）。

```bash
cd "$APP_DIR"
git status --short                    # 必须干净；有本地改动先查明
git fetch --tags
OLD_REV="$(git rev-parse --short HEAD)"
echo "当前版本: $OLD_REV"
```

按 3.2 做一次在线备份，并记下备份文件名：

```bash
STAMP="$(date +%Y%m%d-%H%M%S)"
PRE_UPGRADE="$BACKUP_DIR/pre-upgrade-$STAMP.sqlite"
sqlite3 "$DB" ".backup '$PRE_UPGRADE'"
sqlite3 "$PRE_UPGRADE" "PRAGMA integrity_check;"
echo "$PRE_UPGRADE"
```

**影响**：`[本机写]`。这是回滚的唯一数据退路，备份失败就**不要升级**。

### 4.2 执行升级

以目标 tag 为例；**把 `NEW_REF` 改成实际发布 tag**：

```bash
cd "$APP_DIR"
NEW_REF=v0.2.0
git rev-parse --verify "$NEW_REF"
```

**影响**：`[只读]`，只验证 tag 存在。

先看这次升级有没有数据库迁移（有迁移 = 回滚必须恢复备份）：

```bash
git diff --name-only "$OLD_REV".."$NEW_REF" -- 'apps/api/migrations/*.sql'
```

**影响**：`[只读]`。输出非空即有迁移。

```bash
sudo systemctl stop lxx-cook
git checkout "$NEW_REF"
pnpm install --frozen-lockfile
pnpm build
sudo systemctl start lxx-cook
```

**影响**：`[停机]` + `[外网]`（装依赖）+ `[本机写]`（构建产物）。迁移在启动时自动执行；失败会拒绝启动，不会半迁移。

升级后验收：

```bash
sleep 3
curl -sS -o /tmp/lxx-health.json -w 'HTTP %{http_code}\n' "$BASE_URL/health"
cat /tmp/lxx-health.json
curl -fsS "$BASE_URL/api/v1/inventory?limit=1" >/dev/null && echo "inventory ok"
curl -fsS "$BASE_URL/api/v1/recommendations?limit=1" >/dev/null && echo "recommend ok"
sudo journalctl -u lxx-cook -n 50 --no-pager
```

**影响**：`[只读]`。要求健康 `ok`、`schemaVersion` 为新版本、两条业务接口 200、日志无 `ERROR`。

### 4.3 回滚

**情况 A：本次升级没有迁移**（4.2 的 diff 为空）——只回代码：

```bash
cd "$APP_DIR"
sudo systemctl stop lxx-cook
git checkout "$OLD_REV"
pnpm install --frozen-lockfile
pnpm build
sudo systemctl start lxx-cook
```

**影响**：`[停机]`。数据不动，风险低。

**情况 B：本次升级执行了迁移**——必须「旧代码 + 迁移前备份」一起回：

```bash
cd "$APP_DIR"
sudo systemctl stop lxx-cook
git checkout "$OLD_REV"
pnpm install --frozen-lockfile
pnpm build

# 默认取最近一次升级前备份；也可改成 4.1 记录的具体文件
RESTORE_FROM="$(ls -1t "$BACKUP_DIR"/pre-upgrade-*.sqlite | head -n1)"
echo "将恢复: $RESTORE_FROM"
test -f "$RESTORE_FROM" || { echo "备份不存在，停止"; exit 1; }
sqlite3 "$RESTORE_FROM" "PRAGMA integrity_check;"
cp -p -- "$RESTORE_FROM" "$DB.restore"
rm -f -- "$DB" "$DB-wal" "$DB-shm"
mv -- "$DB.restore" "$DB"
chmod 600 "$DB"
# 若服务以专用用户运行：sudo chown <service-user>:<service-group> "$DB"

sudo systemctl start lxx-cook
```

**影响**：`[停机]` + `[数据覆盖]`。升级后产生的业务数据会丢；执行前先把当前库另存为 `post-upgrade-*.sqlite`，便于事后取证。

回滚验收同 3.5。**不要**只回代码却保留新 schema，也不要手工删 `schema_migration` 里的行。

### 4.4 变更记录（每次升级/回滚都填）

```text
时间：2026-11-28 20:10 +08:00
操作人：诸小运
动作：升级 / 回滚
版本：OLD_REV -> NEW_REF
是否含迁移：是 / 否
备份文件：backups/pre-upgrade-20261128-120000.sqlite
验证：/health 200 ok；schemaVersion=3；库存/推荐 200
回滚命令：见 4.3 情况 B（RESTORE_FROM=...）
异常与处理：无
```

---

## 5. 健康检查与监控

### 5.1 存活检查

`GET /health` 不在 `/api/v1` 下，不返回业务数据；`degraded` 时返回 `503`。

**影响**：`[只读]`。

```bash
curl -sS -o /tmp/lxx-health.json -w 'HTTP %{http_code}\n' "$BASE_URL/health"
cat /tmp/lxx-health.json
```

一键判定（退出码非 0 即异常，可直接给监控用）：

```bash
curl -sS -o /tmp/lxx-health.json -w '%{http_code}' "$BASE_URL/health" \
  | grep -qx 200 \
  && jq -e '.status == "ok" and .db == "ok" and (.schemaVersion != null) and (.seedVersion != null)' /tmp/lxx-health.json
```

**影响**：`[只读]`。

### 5.2 业务冒烟

**影响**：`[只读]`（只发 GET）。

```bash
TODAY="$(TZ=Asia/Shanghai date +%F)"
curl -fsS "$BASE_URL/api/v1/inventory?limit=1" | jq -e '.totalInStock >= 0' >/dev/null && echo "inventory ok"
curl -fsS "$BASE_URL/api/v1/recipes?limit=1" | jq -e '.total >= 20' >/dev/null && echo "recipes ok"
curl -fsS "$BASE_URL/api/v1/recommendations?limit=1" | jq -e '.items | length >= 1' >/dev/null && echo "recommend ok"
curl -fsS "$BASE_URL/api/v1/menus/$TODAY" | jq -e 'type == "object"' >/dev/null && echo "menu ok"
curl -fsS -o /dev/null -w 'web %{http_code}\n' "$BASE_URL/"
```

### 5.3 数据库与磁盘

**影响**：`[只读]`。`quick_check` 在运行中可读；不要在高频写入时跑 `integrity_check`。

```bash
sqlite3 "$DB" "PRAGMA quick_check; SELECT MAX(version) FROM schema_migration; SELECT COUNT(*) AS inventory_rows FROM inventory_item;"
du -h "$DB" "$DB-wal" 2>/dev/null
df -h "$APP_DIR"
```

### 5.4 阈值与告警建议

| 指标 | 采集 | 阈值 | 动作 |
|---|---|---|---|
| `/health` | 30 秒一次 | 连续 3 次非 200 或 `status!=ok` | 告警；按第 6 节查 `db`/磁盘/日志 |
| 页面/API | 5 分钟一次 | `/` 非 200 或 `/api/v1/inventory` 非 200 | 告警 |
| 5xx 比例 | 日志聚合 | 5 分钟内 > 1% 且请求数 ≥ 20 | 告警并保留 `requestId` 样本 |
| 响应时间 | 日志耗时 | p95 > 500 ms 持续 10 分钟 | 查慢查询/磁盘；本地单用户正常应 < 100 ms |
| 磁盘 | `df` | 可用 < 10% 或 < 2 GB | 清旧备份、扩容 |
| 备份年龄 | 备份目录 | 最新备份 > 26 小时 | 告警，补一次 3.2 |
| WAL 大小 | `du` | `-wal` > 100 MB 持续 10 分钟 | 查长读事务/未 checkpoint |
| 进程 | systemd | `is-active` 非 `active` | 告警；`Restart=on-failure` 已兜底 |

v0.1 不引入 APM。以上用「定时 curl + journalctl + df」即可，脚本放 `scripts/` 之外的运维机，避免污染仓库。

---

## 6. 常见故障处置

### 6.1 启动失败：端口被占用（`EADDRINUSE`）

**影响**：`[只读]` 诊断。

```bash
sudo systemctl status lxx-cook --no-pager
sudo journalctl -u lxx-cook -n 50 --no-pager | grep -i -E 'EADDRINUSE|address already in use'
lsof -nP -iTCP:$PORT -sTCP:LISTEN
```

处置：

- 占用者是旧的 lxx-cook 进程：`sudo systemctl stop lxx-cook`，确认端口释放后再 `start`。
- 是别的程序：**不要直接 kill**；改 `LXXCOOK_PORT` 与反向代理/书签，或让占用方让位。
- 改端口后同步 `PORT`、`BASE_URL`，重启并重跑 1.5。

### 6.2 `SQLITE_BUSY` / 数据库被锁

**影响**：`[只读]` 诊断。

```bash
sudo journalctl -u lxx-cook -n 100 --no-pager | grep -i -E 'SQLITE_BUSY|database is locked'
lsof "$DB" "$DB-wal" "$DB-shm" 2>/dev/null
pgrep -af 'lxx-cook|apps/api'
```

处置：

1. 确认只有一个应用进程持有数据库；多出来的实例立即停掉（`systemctl stop`，不要 `kill -9`）。
2. 检查是否有外部 `sqlite3` 长事务（例如忘了退出的交互式会话）。
3. 应用已配置 `busy_timeout`；持续 busy 说明有长写事务或磁盘极慢，查日志里耗时最长的请求。
4. 仍不恢复：停机 → `sqlite3 "$DB" "PRAGMA quick_check;"` → 重启。必要时按 3.5 恢复。

### 6.3 磁盘满 / 无法写入

**影响**：`[只读]` 诊断。

```bash
df -h "$APP_DIR"
du -sh "$DATA_DIR" "$BACKUP_DIR" 2>/dev/null
ls -1t "$BACKUP_DIR"/lxx-cook-*.sqlite | wc -l
sudo journalctl -u lxx-cook -n 50 --no-pager | grep -i -E 'ENOSPC|no space'
```

处置：按 3.3 删旧备份（**只删备份**）→ 确认 `df` 有余量 → 重启服务 → 跑 1.5。不要为了腾空间删 `data/` 下的库或 WAL。

### 6.4 启动即退出：迁移失败

**影响**：`[只读]` 诊断。

```bash
sudo journalctl -u lxx-cook -n 120 --no-pager
sqlite3 "$DB" "SELECT version, applied_at FROM schema_migration ORDER BY version;"
```

处置：

1. 不要手工改 `schema_migration`，也不要删表「重来」。
2. 若迁移脚本本身有错：回退到上一版本代码（4.3 情况 A），把日志和失败版本号交给开发修新迁移。
3. 若迁移已部分执行（SQLite DDL 在事务中，正常不应出现）：按 4.3 情况 B 恢复迁移前备份。
4. 恢复后确认 `/health` 的 `schemaVersion` 与代码期望一致。

### 6.5 启动即退出：种子校验失败

**影响**：`[只读]` 诊断。

```bash
sudo journalctl -u lxx-cook -n 120 --no-pager | grep -i -E 'seed|fixture|ingredient|recipe'
sqlite3 "$DB" "SELECT seed_key, version, content_hash FROM seed_meta ORDER BY seed_key;"
```

处置：种子校验失败是「数据/代码不匹配」，不是运行时能修的。回退代码或恢复备份；**不要**手工往 `ingredient`/`recipe` 插行绕过校验。确认修复后重启，种子会按 `content_hash` 幂等重放，不会覆盖用户库存与菜单。

### 6.6 `/health` 返回 `degraded` / `db: error`

**影响**：`[只读]` 诊断。

```bash
curl -sS "$BASE_URL/health" | jq .
sqlite3 "$DB" "PRAGMA quick_check;"
ls -l "$DB" "$DB-wal" "$DB-shm" 2>/dev/null
df -h "$APP_DIR"
sudo journalctl -u lxx-cook -n 100 --no-pager | grep -i -E 'error|sqlite|db'
```

按结果分流：磁盘满 → 6.3；锁 → 6.2；`quick_check` 非 `ok` → 停机并按 3.5 恢复最近一个通过 `integrity_check` 的备份；权限错 → 6.9。

### 6.7 原生模块 ABI 不匹配（换过 Node 版本）

典型报错：`NODE_MODULE_VERSION ...`、`invalid ELF header`、`cannot open shared object file`。

**影响**：`[停机]` + `[本机写]`（重编译依赖）。

```bash
node -v
cd "$APP_DIR"
pnpm rebuild
sudo systemctl restart lxx-cook
```

仍失败：确认 Node 大版本与部署时一致（建议 22.x），`pnpm install --frozen-lockfile` 后重新 `pnpm build`。不要在 ARM/ x86 之间直接拷 `node_modules`。

### 6.8 WAL 持续增长

**影响**：`[只读]` 诊断。

```bash
ls -lh "$DB" "$DB-wal" 2>/dev/null
sqlite3 "$DB" "PRAGMA wal_checkpoint(PASSIVE);"
lsof "$DB" 2>/dev/null
```

处置：先排除长读事务/第二个进程；正常关闭再启动会触发 checkpoint。**不要**在服务运行时删 `-wal` 文件，那等于丢已提交事务。

### 6.9 权限错误（数据目录不可写）

**影响**：`[只读]` 诊断；修复为 `[本机写]`。

```bash
namei -l "$DB"
sudo -u "$USER" test -w "$DATA_DIR" && echo "writable" || echo "NOT writable"
```

修复（按实际服务用户；当前用户运行就用 `$USER`）：

```bash
sudo chown -R "$USER":"$(id -gn)" "$DATA_DIR" "$BACKUP_DIR"
sudo chmod 700 "$DATA_DIR" "$BACKUP_DIR"
sudo chmod 600 "$DB" 2>/dev/null || true
sudo systemctl restart lxx-cook
```

**影响**：`[停机]` + 改文件属主/权限。不要用 `chmod 777` 换省事。

### 6.10 页面 200 但白屏 / 静态资源 404

**影响**：`[只读]` 诊断。

```bash
curl -sS -o /dev/null -w '%{http_code}\n' "$BASE_URL/"
ls -la "$APP_DIR/apps/web/dist" 2>/dev/null | head
sudo journalctl -u lxx-cook -n 50 --no-pager | grep -i -E 'static|dist|404'
```

处置：`pnpm build` 是否成功、`apps/web/dist` 是否存在、启动工作目录是否 `$APP_DIR`。重新构建并重启；仍 404 则检查 Fastify 静态文件根路径配置。

### 6.11 时间/临期判断不对

**影响**：`[只读]` 诊断。

```bash
date
TZ=Asia/Shanghai date
curl -sS "$BASE_URL/health" >/dev/null
sqlite3 "$DB" "SELECT date('now','+8 hours');"
```

业务「今天」由服务端按 `Asia/Shanghai` 计算，与浏览器无关。若服务进程 `TZ` 不对，修 `.env` 的 `TZ` 后重启；不要改系统时区，也不要批量改数据里的日期。

### 6.12 备份失败 / 备份校验不通过

**影响**：`[本机写]`（重做备份）。

```bash
df -h "$BACKUP_DIR"
ls -ld "$BACKUP_DIR"
sqlite3 "$DB" ".backup '$BACKUP_DIR/manual-$(date +%Y%m%d-%H%M%S).sqlite'"
```

处置：磁盘满按 6.3；目录不可写按 6.9；`.backup` 报错时看是否库损坏（`PRAGMA quick_check`）。**校验不通过的备份一律删除，不得用于恢复。**

---

## 7. 一页速查

| 场景 | 命令 | 影响 |
|---|---|---|
| 看状态 | `sudo systemctl status lxx-cook --no-pager` | 只读 |
| 起/停/重启 | `sudo systemctl start\|stop\|restart lxx-cook` | 停机 |
| 看日志 | `sudo journalctl -u lxx-cook -n 200 --no-pager` | 只读 |
| 健康 | `curl -sS "$BASE_URL/health" \| jq .` | 只读 |
| 备份 | `sqlite3 "$DB" ".backup '$BACKUP_DIR/lxx-cook-$(date +%Y%m%d-%H%M%S).sqlite'"` | 本机写 |
| 校验备份 | `sqlite3 <备份> "PRAGMA integrity_check;"` | 只读 |
| 恢复 | 第 3.5 节（先停服务、先留安全备份） | 停机 + 数据覆盖 |
| 升级 | 第 4.2 节（先备份、看迁移 diff） | 停机 |
| 回滚 | 第 4.3 节（有迁移必须恢复备份） | 停机 + 数据覆盖 |
| 完整性 | `sqlite3 "$DB" "PRAGMA quick_check;"` | 只读 |

**对外边界**：v0.1 无鉴权，只能绑定 `127.0.0.1`。远程访问必须加 TLS + 鉴权（反向代理 Basic Auth/OAuth 或应用内会话），并补 CSRF 防护；在此之前不要改 `LXXCOOK_HOST`，不要做端口映射。

---

## 8. 变更记录

| 日期 | 版本 | 改了什么 | 为什么 |
|---|---|---|---|
| 2026-11-28 | v0.1 | 初稿：首次部署、启停、SQLite 一致性备份/恢复、升级回滚、健康检查、12 类故障处置 | 架构已定「单进程 + SQLite 单文件」，需要可执行的运维口径 |
