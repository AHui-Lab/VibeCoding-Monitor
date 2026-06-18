# VibeCoding Monitor

把闲置 Android 手机变成一块通过 USB 连接的 VibeCoding 状态监视屏。它可以自动识别 Codex 的运行、完成、等待授权和中断状态，同时显示 Windows 主机的 CPU、内存、磁盘、电池、网络和进程信息。

## 功能

- 自动读取本机 Codex rollout，识别 `Running`、`Completed`、`Needs approval` 和 `Interrupted`
- 通过 ADB reverse 使用 USB 连接，无需手机和电脑处于同一局域网
- 显示 CPU、内存、磁盘、电池、网络与高占用进程
- 移动端自适应界面和断线重连
- 支持 API 和 PowerShell 脚本手动覆盖状态

## 环境要求

- Windows 10/11
- Node.js 18 或更高版本
- Python 3
- Android Platform Tools (`adb`)
- 已开启“开发者选项”和“USB 调试”的 Android 手机

## 快速开始

```powershell
git clone https://github.com/AHui-Lab/VibeCoding-Monitor.git
cd VibeCoding-Monitor
powershell -ExecutionPolicy Bypass -File .\scripts\start-all.ps1
```

首次连接时，请在手机上允许这台电脑进行 USB 调试。脚本会自动启动服务、建立 USB 端口映射，并在手机浏览器打开：

```text
http://127.0.0.1:8731
```

停止所有后台组件：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\stop-all.ps1
```

脚本会优先使用 PATH 中的 `adb`，也会检查常见的 Android SDK 和 Platform Tools 安装位置。

## 分步运行

只启动监视服务：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-monitor.ps1
```

只建立 Android USB 映射：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\connect-android-usb.ps1
```

保持 USB 映射在线：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\keep-android-usb.ps1
```

## 状态识别

默认状态为 `auto`。服务读取 Codex 在 `%USERPROFILE%\.codex\sessions` 下最新的 rollout JSONL，并根据未完成工具调用、授权请求、完成事件和中断事件推断状态。会话内容不会发送到网络。

也可以手动设置：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\set-vibe-status.ps1 `
  -Status needs_approval `
  -Title "Needs approval" `
  -Detail "Codex is waiting for approval."
```

可用状态：`auto`、`idle`、`running`、`completed`、`needs_approval`、`blocked`。

## 配置

- 服务端口：环境变量 `PORT`，默认 `8731`
- 监听地址：环境变量 `HOST`，默认 `0.0.0.0`
- 初始状态：首次启动时由 `monitor-state.example.json` 创建

## 故障排查

- `adb devices` 没有设备：重新插拔 USB、选择“传输文件”，并在手机上重新允许 USB 调试。
- 反复要求授权：关闭会启动旧版 ADB 的手机助手或投屏软件，确保系统只运行一套 Platform Tools。
- 手机显示无法连接：运行 `adb reverse tcp:8731 tcp:8731`，并确认电脑端 `http://127.0.0.1:8731` 可访问。
- 状态没有变化：确认 Codex 正在本机运行，并检查 `%USERPROFILE%\.codex\sessions` 是否产生新的 rollout 文件。

## 隐私

本项目完全在本机运行。请勿把 `monitor-state.json`、Codex 会话日志、手机序列号或包含用户名的本机路径提交到公开仓库。

## License

[MIT](LICENSE)
