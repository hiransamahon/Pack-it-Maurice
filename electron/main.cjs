const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron')
const path = require('path')
const fs = require('fs/promises')

function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize
  const small = area.width < 1500 || area.height < 940
  const win = new BrowserWindow({
    width: Math.min(1440, area.width),
    height: Math.min(900, area.height),
    minWidth: 1000,
    minHeight: 640,
    title: 'Pack it Maurice',
    backgroundColor: '#f3f8fd',
    icon: path.join(__dirname, '..', 'dist', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Keep rendering videos at full speed when the window is behind another one.
      backgroundThrottling: false,
    },
  })

  // Open external links in the user's normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url)
    return { action: 'deny' }
  })

  // On laptop-sized screens, use the whole screen so the panels aren't squeezed.
  if (small) win.maximize()

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) win.loadURL(devUrl)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

ipcMain.handle('save-file', async (_event, { defaultName, data, filters }) => {
  const win = BrowserWindow.getFocusedWindow()
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), defaultName),
    filters,
  })
  if (canceled || !filePath) return { saved: false }
  const buffer = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
  await fs.writeFile(filePath, buffer)
  return { saved: true, filePath }
})

ipcMain.handle('show-in-folder', (_event, filePath) => shell.showItemInFolder(filePath))

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
