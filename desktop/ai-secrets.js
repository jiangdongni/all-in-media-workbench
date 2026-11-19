function createAiSecrets(safeStorage, platform = process.platform) {
  return {
    async available() {
      try {
        if(platform==='linux' && safeStorage.getSelectedStorageBackend?.()==='basic_text')return false;
        return typeof safeStorage.isAsyncEncryptionAvailable==='function' ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
      }catch{return false;}
    },
    async seal(value) {
      if(!await this.available())throw Error('系统安全存储不可用');
      const bytes=typeof safeStorage.encryptStringAsync==='function' ? await safeStorage.encryptStringAsync(value) : safeStorage.encryptString(value);
      return bytes.toString('base64');
    },
    async open(value) {
      if(!await this.available())throw Error('系统安全存储不可用');
      if(typeof safeStorage.decryptStringAsync==='function')return (await safeStorage.decryptStringAsync(Buffer.from(value,'base64'))).result;
      return safeStorage.decryptString(Buffer.from(value,'base64'));
    }
  };
}
module.exports={createAiSecrets};
