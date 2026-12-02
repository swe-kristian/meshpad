# Benchmarks

## Environment

| Item | Value |
| --- | --- |
| CPU | 2 cores, x86-64 |
| RAM | 4 GB |
| Kernel | Linux 5.10.134 |
| OS | Debian container |
| Toolchain | Node 24.22.3, TypeScript 5.7, Vite, Vitest |

The machine is a shared sandbox. Absolute numbers are for comparing this
project with itself and with the baseline on the same box.

## Results

| Benchmark | Result |
| --- | --- |
| Merge 100,000 operations | 654,979 ops/sec |
| Apply 100,000 into a non-empty replica | 669,536 ops/sec |
| Encode 100,000 operations | 902,679 ops/sec |
| One-edit sync latency | p50 0.41 ms, p95 0.79 ms, p99 1.19 ms |
| Memory per document | about 470 bytes per character |
| Tests | 46 passed |

## Method

The merge benchmark builds a fresh replica and applies 100,000 operations. The sync benchmark sends 2,000 one-edit frames through the in-process transport and reports percentiles. The memory benchmark measures heap delta per document size.

## Reproduction

```bash
npm run bench
```

## Caveats

- The sandbox has 2 cores and shared I/O. Absolute numbers are not capacity
  planning.
- The benchmark uses the default configuration unless stated.
- External comparisons are noted when they were run; otherwise the gap is
  stated in the limitations.
