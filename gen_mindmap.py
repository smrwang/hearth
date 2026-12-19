from PIL import Image, ImageDraw, ImageFont, ImageFilter

W = 2400
FREG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
FBOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"

def font(size, bold=False):
    return ImageFont.truetype(FBOLD if bold else FREG, size, index=2)

BRANCHES = [
    ("即时通讯", "#2563EB", [
        "会话：单聊 / 群聊 / 频道 / 话题 / Bot 会话",
        "消息：文本 / Markdown / 图片 / 语音 / 视频 / 文件",
        "富消息：表情包 / 卡片 / 投票 / 位置",
        "操作：引用 / 转发 / 撤回 / 编辑 / 置顶 / 收藏",
        "群管理：群主 / 群管理员 / 公告 / 禁言 / 入群审核",
        "状态与同步：已读 / 未读 / 在线 / 多端 / 漫游 / 离线",
        "关系与隐私：好友 / 备注 / 分组 / 黑名单 / 举报",
        "通知：系统通知 / 应用内 / 桌面 / 免打扰",
        "通话与开放：WebRTC / 屏幕共享 / Bot / Webhook",
        "角色：平台管理员 / 用户 / 群主 / 群管理员",
    ]),
    ("社区与反馈", "#7C3AED", [
        "反馈提交：类型 / 附件 / 设备与版本信息 / 日志",
        "反馈流转：待受理 → 已确认 → 修复中 → 待验证 → 完成",
        "反馈互动：评论 / 投票 / 合并去重 / 订阅通知",
        "转任务闭环：反馈 ↔ 任务 双向关联",
        "论坛：板块 / 主题 / 回帖 / 精华 / 审核",
        "公告 · 更新日志 · 下载中心",
        "用户主页：资料 / 发帖 / 反馈记录",
    ]),
    ("研发协作", "#059669", [
        "项目：成员 / 角色 / 模板 / 模块 / 标签 / 工作流",
        "工作项：需求 / 任务 / 缺陷 / 测试 / 子任务 / 依赖",
        "字段：负责人 / 优先级 / 严重度 / 截止 / 工时 / 验收",
        "视图：看板 / 列表 / 表格 / 日历 / 甘特",
        "迭代与版本：Sprint / 里程碑 / 发布检查单 / 更新日志",
        "流程：状态机 / 评审 / 验收 / 超期提醒",
        "文档：Wiki / 模板 / 历史版本 / 评论",
        "集成与报表：仓库 / PR / Webhook / 统计导出",
        "项目 ↔ 群：绑定群聊 / 群内派单 / 进度播报",
    ]),
    ("连接与注册", "#0891B2", [
        "客户端空壳：不内置任何服务器地址",
        "扫码连接：服务器二维码 / 邀请码二维码",
        "手动输入地址 / 多服务器档案切换",
        "注册模式：开放 / 邀请 / 审核 / 关闭",
        "嵌入二维码：复制 HTML / iframe / 实时刷新",
    ]),
    ("账号与平台", "#D97706", [
        "角色与权限：管理员 / 用户 / 群主 / 群管理员 / 版主",
        "团队空间：创建 / 邀请 / 成员 / 多空间",
        "账号与设置：登录 / 找回 / 2FA / 主题 / 语言",
        "管理后台：用户 / 内容审核 / 举报 / 配置 / 审计",
        "安全：JWT / 限流 / 备份 / 审计日志",
    ]),
    ("客户端", "#DB2777", [
        "Web：响应式 / PWA / 功能最全",
        "HarmonyOS：ArkTS 原生 / 沉浸光感 / 兼容降级",
        "Android：Kotlin + Jetpack Compose",
        "Windows / Linux：Tauri 2 / 托盘 / 多窗口",
        "同步：五端在线 / 推送 / 离线补拉 / 缓存",
    ]),
    ("技术底座", "#475569", [
        "服务：Go 单二进制 / WebSocket / 后台任务",
        "数据：SQLite 默认 / PostgreSQL 可选",
        "推送：WS / Push Kit / 桌面通知 / 适配器",
        "部署：4C4G 单机 / Docker / Nginx / 备份",
        "质量：测试 / 日志 / 监控 / OpenAPI",
    ]),
]

ROW = 64
BOX_H = 50
BRANCH_GAP = 30
HEADER = 300
FOOTER = 90
total_rows = sum(len(b[2]) for b in BRANCHES)
H = HEADER + total_rows * ROW + (len(BRANCHES) - 1) * BRANCH_GAP + FOOTER

img = Image.new("RGB", (W, H), "white")
d = ImageDraw.Draw(img)
top = (255, 255, 255)
bot = (235, 240, 254)
for y in range(H):
    t = y / max(1, H - 1)
    d.line([(0, y), (W, y)], fill=tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)))

blob = Image.new("RGBA", (W, H), (0, 0, 0, 0))
bd = ImageDraw.Draw(blob)
bd.ellipse((-260, -220, 760, 720), fill=(219, 234, 254, 80))
bd.ellipse((W - 900, H - 900, W + 260, H + 260), fill=(224, 231, 255, 110))
bd.ellipse((W - 500, 40, W + 200, 520), fill=(254, 243, 199, 60))
blob = blob.filter(ImageFilter.GaussianBlur(140))
img = Image.alpha_composite(img.convert("RGBA"), blob).convert("RGB")
d = ImageDraw.Draw(img)

F_TITLE = font(74, True)
F_SUB = font(30)
F_PILL = font(22, True)
F_ROOT = font(52, True)
F_ROOT_SUB = font(20)
F_BRANCH = font(34, True)
F_LEAF = font(25)
F_FOOT = font(21)

d.text((72, 58), "Hearth · 功能思维导图", font=F_TITLE, fill="#0B1220")
d.text((76, 170), "Chat · Community · Projects ｜ 聊天 × 社区反馈 × 研发协作 × 自托管开源", font=F_SUB, fill="#475569")
pill = "v0.2 · 设计草案 · 2026-12-18"
pb = d.textbbox((0, 0), pill, font=F_PILL)
pw = pb[2] - pb[0] + 44
d.rounded_rectangle((W - 72 - pw, 74, W - 72, 74 + 48), radius=24, fill="#0F172A")
d.text((W - 72 - pw + 22, 74 + 24), pill, font=F_PILL, fill="#E2E8F0", anchor="lm")
d.line([(72, 240), (W - 72, 240)], fill="#E2E8F0", width=2)

ROOT_X1, ROOT_X2 = 72, 400
BR_X1, BR_X2 = 520, 980
LF_X1, LF_X2 = 1060, W - 72

y = HEADER
branch_centers = []
leaf_centers = {}
for name, color, leaves in BRANCHES:
    centers = [y + i * ROW + BOX_H / 2 for i in range(len(leaves))]
    leaf_centers[name] = (centers, leaves)
    branch_centers.append(sum(centers) / len(centers))
    y += len(leaves) * ROW + BRANCH_GAP

root_cy = sum(branch_centers) / len(branch_centers)

def bezier(p0, p1, p2, p3, n=28):
    pts = []
    for i in range(n + 1):
        t = i / n
        mt = 1 - t
        pts.append((mt**3*p0[0] + 3*mt*mt*t*p1[0] + 3*mt*t*t*p2[0] + t**3*p3[0],
                    mt**3*p0[1] + 3*mt*mt*t*p1[1] + 3*mt*t*t*p2[1] + t**3*p3[1]))
    return pts

conn = Image.new("RGBA", (W, H), (0, 0, 0, 0))
cd = ImageDraw.Draw(conn)
for (name, color, leaves), bcy in zip(BRANCHES, branch_centers):
    c = tuple(int(color[i:i+2], 16) for i in (1, 3, 5))
    cd.line(bezier((ROOT_X2, root_cy), (ROOT_X2 + 70, root_cy), (BR_X1 - 70, bcy), (BR_X1, bcy)),
            fill=c + (150,), width=5)
    for cy in leaf_centers[name][0]:
        cd.line(bezier((BR_X2, bcy), (BR_X2 + 34, bcy), (LF_X1 - 34, cy), (LF_X1, cy)),
                fill=c + (105,), width=3)
img = Image.alpha_composite(img.convert("RGBA"), conn).convert("RGB")
d = ImageDraw.Draw(img)

rh = 180
d.rounded_rectangle((ROOT_X1, root_cy - rh/2, ROOT_X2, root_cy + rh/2), radius=34, fill="#0F172A")
d.text(((ROOT_X1 + ROOT_X2) / 2, root_cy - 34), "Hearth", font=F_ROOT, fill="white", anchor="mm")
d.text(((ROOT_X1 + ROOT_X2) / 2, root_cy + 18), "Chat · Community · Projects", font=F_ROOT_SUB, fill="#94A3B8", anchor="mm")
d.text(((ROOT_X1 + ROOT_X2) / 2, root_cy + 50), "v0.2", font=F_ROOT_SUB, fill="#64748B", anchor="mm")

for (name, color, leaves), bcy in zip(BRANCHES, branch_centers):
    c = tuple(int(color[i:i+2], 16) for i in (1, 3, 5))
    d.rounded_rectangle((BR_X1, bcy - 32, BR_X2, bcy + 32), radius=18, fill=c)
    d.text(((BR_X1 + BR_X2) / 2, bcy), name, font=F_BRANCH, fill="white", anchor="mm")
    for leaf, cy in zip(leaves, leaf_centers[name][0]):
        d.rounded_rectangle((LF_X1, cy - BOX_H/2, LF_X2, cy + BOX_H/2), radius=16,
                            fill="#FFFFFF", outline="#DFE6F3", width=2)
        d.ellipse((LF_X1 + 22, cy - 6, LF_X1 + 34, cy + 6), fill=c)
        d.text((LF_X1 + 50, cy), leaf, font=F_LEAF, fill="#1E293B", anchor="lm")

d.text((W / 2, H - 46), "Hearth · 产品设计文档 v0.2 配图 ｜ 详细功能、技术选型与里程碑见设计文档",
       font=F_FOOT, fill="#94A3B8", anchor="mm")

img.save("Hearth-功能思维导图-v0.2.png", optimize=True)
print("saved", img.size)
