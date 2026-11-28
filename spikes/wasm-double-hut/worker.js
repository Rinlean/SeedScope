self.onmessage = async ({ data: { module, start, count } }) => {
  try {
    const instance = await WebAssembly.instantiate(module, {
      wasi_snapshot_preview1: {
        environ_sizes_get(count, bytes) {
          const memory = new DataView(instance.exports.memory.buffer);
          memory.setUint32(count, 0, true);
          memory.setUint32(bytes, 0, true);
          return 0;
        },
        environ_get() { return 0; },
        fd_close() { return 8; },
        fd_fdstat_get() { return 8; },
        fd_prestat_get() { return 8; },
        fd_prestat_dir_name() { return 8; },
        fd_seek() { return 8; },
        fd_write(fd, iov, iovCount, written) {
          const buffer = instance.exports.memory.buffer;
          const memory = new DataView(buffer);
          const decoder = new TextDecoder();
          let size = 0;
          let message = "";
          for (let index = 0; index < iovCount; index++) {
            const pointer = memory.getUint32(iov + index * 8, true);
            const length = memory.getUint32(iov + index * 8 + 4, true);
            size += length;
            message += decoder.decode(new Uint8Array(buffer, pointer, length), { stream: true });
          }
          (fd === 2 ? console.error : console.log)(message + decoder.decode());
          memory.setUint32(written, size, true);
          return 0;
        },
        proc_exit(code) {
          throw new Error(`Cubiomes exited with status ${code}`);
        },
      },
    });
    const engine = instance.exports;
    engine._initialize?.();
    const started = performance.now();
    const result = engine.search(BigInt(start), count);
    const searchMs = performance.now() - started;
    try {
      const rows = new BigInt64Array(engine.memory.buffer, engine.result_data(result), engine.result_count(result) * 7);
      const matches = [];
      for (let index = 0; index < rows.length; index += 7) {
        matches.push(Array.from(rows.subarray(index, index + 7), String).join(","));
      }
      self.postMessage({ matches, searchMs, memoryBytes: engine.memory.buffer.byteLength });
    } finally {
      engine.free_result(result);
    }
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
