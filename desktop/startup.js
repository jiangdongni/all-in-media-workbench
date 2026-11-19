const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function desktopArgument(value) {
  if (/[\r\n\0]/.test(value)) throw new Error('启动路径无效');
  // Desktop-entry string escapes are decoded before Exec quoting; percent is a field-code marker.
  const quoted = '"' + value.replace(/%/g, '%%').replace(/[\\"`$]/g, '\\$&') + '"';
  return quoted.replace(/\\/g, '\\\\');
}
function createStartup(app, executable = process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE || process.execPath,
  { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const dataArgument = process.argv.find(value => value.startsWith('--data-dir='));
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), ...(dataArgument ? [dataArgument] : [])];
  const options = platform === 'darwin' ? {} : { path: executable, args };
  const config = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config');
  const filename = path.join(config, 'autostart', 'all-in-workbench.desktop');
  return {
    get() {
      if (platform === 'linux') return { supported: true, enabled: fs.existsSync(filename),
        note: '登录 Linux 桌面后自动启动。请先将程序放到固定位置；桌面环境需支持自动启动。' };
      if (!['win32', 'darwin'].includes(platform)) return { supported: false, enabled: false, note: '此系统暂不支持开机自动启动。' };
      const state = app.getLoginItemSettings(options);
      return { supported: true, enabled: state.openAtLogin === true, note: platform === 'darwin'
        ? state.status === 'requires-approval' ? 'macOS 要求你在系统设置「登录项」中批准启动。'
          : '登录 macOS 后自动启动。测试版尚未签名公证，此功能可能无法生效；保存后请核对系统登录项。'
        : '登录 Windows 后自动启动，不用每次手动打开。' };
    },
    set(enabled) {
      if (platform === 'linux') {
        if (enabled) {
          const command = [executable, ...args].map(desktopArgument).join(' ');
          fs.mkdirSync(path.dirname(filename), { recursive: true });
          fs.writeFileSync(filename, '[Desktop Entry]\nType=Application\nName=ALL IN\nExec=' + command
            + '\nTerminal=false\nX-GNOME-Autostart-enabled=true\n', { mode: 0o600 });
        } else if (fs.existsSync(filename)) fs.unlinkSync(filename);
        return;
      }
      if (!['win32', 'darwin'].includes(platform)) throw new Error('此系统暂不支持开机自动启动');
      app.setLoginItemSettings({ ...options, openAtLogin: enabled });
      if (app.getLoginItemSettings(options).openAtLogin !== enabled) throw new Error('开机启动设置未生效，请检查系统登录项；macOS 可能要求已签名公证的应用');
    }
  };
}
module.exports = { createStartup, desktopArgument };
