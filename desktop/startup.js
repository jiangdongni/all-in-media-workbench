function createStartup(app, executable = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath) {
  const dataArgument = process.argv.find(value => value.startsWith('--data-dir='));
  const options = { path: executable, args: [...(app.isPackaged ? [] : [app.getAppPath()]), ...(dataArgument ? [dataArgument] : [])] };
  return {
    get() {
      return { supported: process.platform === 'win32', enabled: app.getLoginItemSettings(options).openAtLogin === true };
    },
    set(enabled) {
      if (process.platform !== 'win32') throw new Error('开机启动仅支持 Windows 桌面版');
      app.setLoginItemSettings({ ...options, openAtLogin: enabled });
      if (app.getLoginItemSettings(options).openAtLogin !== enabled) throw new Error('开机启动设置未生效，请检查 Windows 启动应用设置');
    }
  };
}
module.exports = { createStartup };
