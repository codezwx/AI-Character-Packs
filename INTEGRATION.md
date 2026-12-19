# 角色资源接入与维护 / Integration and maintenance

[中文说明](README.md) · [English](README.en.md) · [自动化维护入口](AGENTS.md)

## 客户端接入

已发布客户端应随应用捆绑一份已验证的目录和固定的 Ed25519 公钥。首次上线先在两个源发布签名目录，再发布支持它的客户端。角色目录和软件更新使用不同的密钥、网络路径及状态文件。

| 用途 | 地址 |
|---|---|
| 国内目录 | [Gitee](https://gitee.com/codezwx/AI-Character-Packs/raw/main/catalog.signed.json) |
| 国际目录 | [GitHub](https://raw.githubusercontent.com/codezwx/AI-Character-Packs/main/catalog.signed.json) |
| Gitee 包 | `https://gitee.com/codezwx/AI-Character-Packs/releases/download/characters/{id}-{version}.zip` |
| GitHub 包 | `https://raw.githubusercontent.com/codezwx/AI-Character-Packs/main/packs/{id}-{version}.zip` |

1. 取两端的 `catalog.signed.json`，限制 2 MiB。外层包含 `payload` 和 `signature` 两个字符串。用固定公钥验证 payload 原始 UTF-8 字节和 Base64 解码后的签名。不要重新序列化，不要在线替换公钥。供人查看的 `catalog.json` 和 `SHA256SUMS` 不单独作为更新依据。
2. 仅接受 schema 1。通过验签后选 revision 较高的目录，相同修订内容冲突或版本倒退时保留缓存。只要一端有效即可使用。离线优先用最近成功的签名缓存，再回退随应用内置的目录。
3. 按 `packs[].id` 对应本地角色。检查 formatVersion 和 minAppVersion。按 models 匹配模型与供应商别名，展示 name、artist、license 和 changelog。新角色按需下载。下架时只停止更新，保留本地文件。
4. 按固定模板拼接 URL。中文先 Gitee，英文先 GitHub。Gitee 使用发行附件，仓库内大文件的 Raw 链接可能要求登录。禁止使用 upstream 作为下载源。下载失败或长度、SHA-256 不符时切换一次，两个源均失败则保留旧版。
5. 在同一文件系统的临时目录安全解包，拒绝越界、符号链接、特殊文件和超限内容。核对 manifest.id、packVersion、姿势文件及 tree。仅替换有可信安装记录且内容仍与历史指纹一致的目录。自定义目录优先。完成后使渲染缓存失效。
6. 保留作品署名及使用条件，展示作品链接。不同版本的素材需分别核对许可。

### 验签示例 / Minimal Node.js verifier

```js
import { createPublicKey, verify } from "node:crypto";
const key = createPublicKey({
  key: Buffer.from("MCowBQYDK2VwAyEAnK6ZgmGV6d3NYWgtPNMbJfD1Rgw1eEV5P2OoQcc7jk0=", "base64"),
  type: "spki", format: "der"
});
export function parseCatalog(text) {
  if (Buffer.byteLength(text) > 2 ** 21) throw Error("oversize");
  const { payload, signature } = JSON.parse(text);
  if (!verify(null, Buffer.from(payload, "utf8"), key, Buffer.from(signature, "base64")))
    throw Error("invalid signature");
  const catalog = JSON.parse(payload);
  if (catalog.schema !== 1) throw Error("incompatible catalog");
  return catalog;
}
```

`archives` 以文件名为键保留所有历史 ZIP 的校验值和解压文件指纹。计算 tree 时，每个文件生成一行 `小写十六进制SHA256 + 两个空格 + 相对路径 + LF`，路径使用正斜杠。按整行 ASCII 顺序排序、拼接后再求 SHA-256。排除客户端自己写入的根目录 .agenthud-pack。任何新文件、文件缺失或指纹差异均应阻止自动替换。

## 新增、更新与下架

1. 使用 Node.js 20+、Git 和 curl，在根目录执行 `npm ci --ignore-scripts`。审核资源和许可。保留旧版 ZIP，新增 `packs/<id>-<version>.zip`。文件名与根目录 manifest.json 的 id、packVersion 一致。id 使用 1 至 64 位小写英文、数字、连字符，避免与现有角色或供应商键冲突。
2. 使用 `agent-speed-character-pack` 格式 v1，包含 idle、cruise、boost、overdrive、redline 五档，每个动作目录都有 atlas.png 和 v1 的 agent-speed-character rig.json。总计至多 128 个条目，ZIP 至多 96 MiB，解压至多 128 MiB。勿嵌套额外根目录。
3. 修改 [characters.json](characters.json)，将顶层 revision 增加 1。更新 ZIP 必须增加该角色 version。仅更正署名、模型别名或更新说明时只增加 revision。除下列字段外，可按需提供 name、artist、license 覆盖清单的显示信息，保留包内原始声明。upstream 为可选的原始出处。下架时移除对应配置，保留原始 ZIP 和校验记录。同步修改两份 README 的角色表。

```json
{
  "version": 1,
  "models": ["example", "example-ai"],
  "minAppVersion": "2.2.2",
  "changelog": {"zh-Hans": ["首次收录"], "en": ["Initial pack"]}
}
```

4. 在签名机运行 `npm run build`，随后运行 `npm run check`、`npm test`、`npm run publish:packs`。最后一条默认只做本地预检。检查改动、双语表格、文件版本与签名。签名私钥来自 CHARACTER_SIGNING_KEY 指定的外部文件，默认路径为用户主目录下的 .ai-character-packs/signing.pem。请离线加密备份，不要放入仓库、日志、对话或软件安装包。验证和接入仅需公钥。此项目已经有签名身份，请勿重新生成。丢失密钥需更新消费者信任的公钥。
5. 经授权后提交到本地 main。确保工作区干净，github 和 gitee 远端指向本项目的 HTTPS Git 地址。发布新附件时通过环境变量提供 GITEE_TOKEN，Git 推送使用本机 Git 登录。仅在明确授权公开发布时执行 `npm run publish:packs -- --apply`。脚本复用 Gitee 现有 characters 发行页、补传新文件、校验附件、推送两个 main，再匿名验签和校验双源包。不会创建提交、强推、删除旧包或发布 AgentHUD。
6. `npm run publish:packs -- --verify` 仅读取线上签名目录和当前 ZIP。首次上线前可用 `--verify-files` 单独验证线上 ZIP。两端推送并非原子事务，网络失败时核查远端提交和附件，恢复后用同一提交重试。若遇 CDN 缓存延迟，等待后重跑 verify。错误包使用更高版本修正，不覆盖原文件。

## English quick start

Pin the public key in the verifier above and keep a signed fallback in the application. Verify each mirror independently before parsing the payload. Use the highest compatible revision and reject rollbacks or conflicting equal revisions. Cache the verified envelope atomically. Only use the two fixed HTTPS archive templates above. Compare both byte length and SHA-256 before extraction. Treat upstream as attribution only. Preserve custom and edited packs, including additional files. Never remove installed packs when a listing disappears.

Maintainers edit characters.json and add immutable versioned ZIPs. Increase revision for every catalog change. Increase packVersion for any archive change. Retain previous ZIPs and artwork notices. Run npm ci --ignore-scripts, npm run build on the signing machine, npm run check, npm test and npm run publish:packs. The default command is a local dry run. After review and authorization, commit the release on main. Only an explicit --apply publishes the reviewed commit and missing Gitee attachments. Use --verify for read-only verification. Never commit or print signing keys or access tokens.
