# Security Policy / 安全策略

## Supported versions / 受支持的版本

Only the latest published version on npm receives security fixes; the host support window (`engines.dsh`) rolls with it. / 只有 npm 上的最新发布版会收到安全修复；`engines.dsh` 声明的宿主支持窗口随它滚动。

## Reporting a vulnerability / 报告漏洞

Please report security issues privately through GitHub's private vulnerability reporting for this repository (<https://github.com/JayYuen666/dsh-zvec-grep/security/advisories/new>) — do **not** open a public issue with exploit details. / 安全问题请通过本仓库的 GitHub 私密漏洞上报提交（勿带利用细节开公开 issue）。

Include: the dsh host version, the `zg` CLI version, and a minimal reproduction. / 请附上：dsh 宿主版本、`zg` CLI 版本，以及最小复现。

## Scope / 范围

- The runtime coupling to the external CLI `zg` as invoked by this plugin: argument construction, index-root selection, and what retrieved snippets feed into model context.
- Index and rebuild surface (`zvecGrepRebuild` remote namespace): what a card write may change, and whether rebuild roots stay inside the workspace.
- Session-content exposure: retrieved snippets carry conversation text; leaks into logs, error text or artifacts are in scope.

## What is out of scope / 不在范围内

- Vulnerabilities in the upstream `zg` engine itself ([@zvec/zvec-grep](https://github.com)) — report those upstream; this package shells out to the declared version.
- Host-side session-query internals beyond this plugin's own retrieval surface.

## Hardening notes / 加固说明

The plugin invokes `zg` as a subprocess with plugin-constructed arguments; query text or indexed content must never become argument syntax. A reproduction where indexed content changes the command line or escapes the configured index roots is a high-priority report. / 本插件以插件构造的参数调用 `zg` 子进程；查询词或索引内容绝不能变成参数语法。索引内容能改变命令行或逃出配置索引根的复现属高优先级报告。
