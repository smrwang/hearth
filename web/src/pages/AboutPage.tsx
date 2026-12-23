import { Link } from 'react-router-dom';
import { appUrl, publicAsset } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { isStaffRole } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { Icon } from '../components/Icon';
import { ClientDownloadButton } from '../components/ClientDownloadButton';

const CAPABILITIES = [
  {
    icon: 'chat',
    title: '消息',
    to: '/chat',
    text: '私聊与群聊、@ 提及、回复、附件、Markdown 与实时音视频通话，消息回执清晰可见。',
  },
  {
    icon: 'feedback',
    title: '社区反馈',
    to: '/feedback',
    text: '像维护一个真实产品一样收集问题：投票、状态流转、官方回复，并可直接转为协作任务。',
  },
  {
    icon: 'forum',
    title: '论坛',
    to: '/forum',
    text: '沉淀经验与讨论，让答案可以事后检索，而不是淹没在聊天记录里。',
  },
  {
    icon: 'projects',
    title: '协作',
    to: '/projects',
    text: '项目、成员与任务看板；任务可指派给项目成员，并通过群通知和站内通知同步进展。',
  },
  {
    icon: 'bell',
    title: '消息中心',
    to: '/notifications',
    text: '提及、私信、任务指派与反馈状态变化统一汇聚，支持在设置里逐项调整提醒偏好。',
  },
  {
    icon: 'bot',
    title: '机器人',
    to: '/bots',
    text: '创建机器人、管理 API 令牌与能力目录，让自动化助手以成员身份参与沟通与协作。',
  },
];

const STEPS = [
  {
    step: '01',
    title: '完善空间信息',
    text: '在「设置」里配置站点名称、描述与注册方式；管理员可以在「管理后台」里开启邮箱验证并检查 SMTP。',
  },
  {
    step: '02',
    title: '找到人和话题',
    text: '在「消息」新建私聊或群聊，输入 @ 后选择成员即可精准提醒；在「论坛」发帖沉淀讨论。',
  },
  {
    step: '03',
    title: '把问题变成任务',
    text: '在「社区反馈」提交问题并参与投票，管理员可将其转为「协作」里的项目任务，指派负责人并跟踪状态。',
  },
  {
    step: '04',
    title: '邀请成员与团队',
    text: '管理员在「管理后台」生成邀请链接，在有效期内打开链接即可完成注册；手机 App 扫描登录页或下载弹窗中的二维码可直接连接当前服务器。',
  },
  {
    step: '05',
    title: '接入自动化',
    text: '在「机器人」创建机器人与 API 令牌，用令牌调用开放接口，把通知、任务和反馈同步到你的工具链。',
  },
];

const FAQS = [
  {
    q: '新手向导什么时候出现？',
    a: '它是服务器部署后的一次性初始化向导：只有平台管理员在首次部署后能看到，按步骤确认站点资料与初始内容。完成后向导入口永久收起，其他账号也不会看到；之后修改站点请前往「管理后台」。',
  },
  {
    q: '手机端进入慢、上下出现白边怎么办？',
    a: '新版客户端已把页面资源内嵌到本地并修正安全区背景，进入速度和状态栏衔接均有改善。请从下载入口更新到最新版本。',
  },
  {
    q: '注册时提示需要邀请码？',
    a: '当站点设置为仅邀请注册，或管理员开启了强制邀请时，注册页会要求填写邀请码。管理员可以在管理后台的邀请面板复制带有邀请码的注册链接。',
  },
  {
    q: '平台管理员、普通管理员和普通用户有什么区别？',
    a: '平台管理员可以修改全部平台设置（站点、注册、邮箱、用户与角色等）；普通管理员不能进入平台设置，但可以创建和管理群聊、项目与任务；普通用户专注消息、私聊、反馈与论坛，不能创建群聊，也不能使用项目。',
  },
  {
    q: '任务为什么没有被指派给某个人？',
    a: '负责人必须是该项目的有效成员。先在项目面板把对方加入项目，再在任务中从其成员列表里选择负责人；指派后对方会收到通知。',
  },
  {
    q: '收不到验证邮件？',
    a: '请管理员在「管理后台 → 邮箱」检查 SMTP 配置与连通性，并确认发件地址允许该站点使用；普通成员可以先查看垃圾邮件目录。',
  },
];

function apiEndpoint() {
  const base = appUrl('').replace(/\/+$/, '');
  return `${base}/api/v1`;
}

export function AboutPage() {
  const { data: instance } = useInstance();
  const { user } = useAuth();
  const isStaff = isStaffRole(user?.role);
  const brandName = instance?.name || 'Hearth';
  const version = instance?.version;

  return (
    <div className="page about-page">
      <section className="about-hero panel">
        <div className="about-hero-copy">
          <div className="about-hero-brand">
            <img src={publicAsset('brand/hearth-icon.svg')} alt="" />
            <span>
              关于 {brandName}
              {version && <em className="about-version">v{version}</em>}
            </span>
          </div>
          <h1>一个把沟通、社区与协作放在一起的空间。</h1>
          <p>
            {instance?.description ||
              'Hearth 为团队与社区提供消息、反馈、论坛、项目协作和 机器人。它由你部署、由你掌控，数据和成员关系都属于你的社区。'}
          </p>
          <div className="about-hero-actions">
            <Link to="/bots" className="btn btn-secondary btn-md">
              <Icon name="bot" size={16} />
              <span className="btn-label">机器人</span>
            </Link>
            <ClientDownloadButton className="about-download" />
          </div>
        </div>
        <div className="about-hero-points" aria-label="平台要点">
          <div>
            <Icon name="globe" size={18} />
            <span>
              <small>运行位置</small>
              <strong>{instance?.url || appUrl('')}</strong>
            </span>
          </div>
          <div>
            <Icon name="users" size={18} />
            <span>
              <small>使用方式</small>
              <strong>网页 · Android · HarmonyOS</strong>
            </span>
          </div>
          <div>
            <Icon name="code" size={18} />
            <span>
              <small>开放接口</small>
              <strong>{apiEndpoint()}</strong>
            </span>
          </div>
        </div>
      </section>

      <section className="about-section">
        <div className="about-section-head">
          <h2>功能一览</h2>
          <p>每个入口只做一件事，但彼此之间保持连接。</p>
        </div>
        <div className="about-grid">
          {CAPABILITIES.filter((item) => item.to !== '/projects' || isStaff).map((item) => (
            <Link key={item.title} to={item.to} className="about-card panel">
              <span className="about-card-icon">
                <Icon name={item.icon} size={20} />
              </span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
              <span className="about-card-link">
                前往{item.title}
                <Icon name="chevron-right" size={14} />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="about-section">
        <div className="about-section-head">
          <h2>五分钟上手</h2>
          <p>从第一条消息到第一个任务，按下面的顺序走一遍即可熟悉全部流程。</p>
        </div>
        <ol className="about-steps">
          {STEPS.map((item) => (
            <li key={item.step} className="panel">
              <span className="about-step-index">{item.step}</span>
              <div>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="about-section about-developer">
        <div className="about-section-head">
          <h2>开发与集成</h2>
          <p>让 Hearth 成为你的工具链里可编程的一环。</p>
        </div>
        <div className="about-developer-grid">
          <div className="panel">
            <h3>机器人与令牌</h3>
            <p>
              在「机器人」创建具有成员身份的机器人，并生成 API 令牌。令牌只显示一次，请妥善保存；
              通过 <code>Authorization: Bearer &lt;TOKEN&gt;</code> 调用接口。
            </p>
            <Link to="/bots" className="about-card-link">
              管理机器人与令牌
              <Icon name="chevron-right" size={14} />
            </Link>
          </div>
          <div className="panel">
            <h3>开放接口</h3>
            <p>
              所有业务能力通过 <code>{apiEndpoint()}</code> 提供，覆盖消息、群组、反馈、论坛、项目任务、通知与实例信息。
              接入前请先在「设置 → 账号」中确认会话与令牌状态。
            </p>
            <a
              href="https://github.com/smrwang/hearth"
              target="_blank"
              rel="noreferrer"
              className="about-card-link"
            >
              查看接口文档与源码
              <Icon name="external" size={14} />
            </a>
          </div>
        </div>
      </section>

      <section className="about-section">
        <div className="about-section-head">
          <h2>常见问题</h2>
          <p>遇到问题时，先从这里找找答案。</p>
        </div>
        <div className="about-faqs">
          {FAQS.map((item) => (
            <details key={item.q} className="about-faq panel">
              <summary>
                {item.q}
                <Icon name="chevron-down" size={16} />
              </summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <footer className="about-footer">
        <img src={publicAsset('brand/hearth-icon.svg')} alt="" />
        <span>
          {brandName} · Chat · Community · Projects
          {version ? ` · v${version}` : ''}
        </span>
      </footer>
    </div>
  );
}
