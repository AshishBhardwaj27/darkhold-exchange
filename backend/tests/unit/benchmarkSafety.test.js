import { describe, it, expect } from 'vitest';
import {
  BENCHMARK_DB_NAME,
  parseMongoUri,
  assertSafeBenchmarkUri,
  assertSafeBenchmarkConnection,
} from '../../benchmarks/lib/dbSafety.js';

describe('benchmark database safety guards', () => {
  it('accepts local mongodb:// URIs targeting darkhold_bench', () => {
    expect(assertSafeBenchmarkUri('mongodb://localhost:27017/darkhold_bench?directConnection=true')).toEqual({
      hosts: ['localhost'],
      dbName: BENCHMARK_DB_NAME,
    });
    expect(assertSafeBenchmarkUri('mongodb://127.0.0.1:27017/darkhold_bench')).toEqual({
      hosts: ['127.0.0.1'],
      dbName: BENCHMARK_DB_NAME,
    });
    expect(assertSafeBenchmarkUri('mongodb://[::1]:27017/darkhold_bench')).toEqual({
      hosts: ['[::1]'],
      dbName: BENCHMARK_DB_NAME,
    });
  });

  it('rejects development and test databases', () => {
    expect(() => assertSafeBenchmarkUri('mongodb://localhost:27017/darkhold?directConnection=true')).toThrow('darkhold_bench');
    expect(() => assertSafeBenchmarkUri('mongodb://localhost:27017/darkhold_test?directConnection=true')).toThrow('darkhold_bench');
    expect(() => assertSafeBenchmarkUri('mongodb://localhost:27017/other_bench')).toThrow('darkhold_bench');
    expect(() => assertSafeBenchmarkUri('mongodb://localhost:27017/')).toThrow('darkhold_bench');
  });

  it('rejects non-local hosts and mongodb+srv:// URIs', () => {
    expect(() => assertSafeBenchmarkUri('mongodb://db.example.com:27017/darkhold_bench')).toThrow('non-local');
    expect(() => assertSafeBenchmarkUri('mongodb://localhost:27017,10.0.0.5:27017/darkhold_bench')).toThrow('non-local');
    expect(() => assertSafeBenchmarkUri('mongodb+srv://cluster.example.net/darkhold_bench')).toThrow('mongodb://');
    expect(() => parseMongoUri('')).toThrow('empty');
  });

  it('verifies live Mongoose connection name matches darkhold_bench', () => {
    expect(() =>
      assertSafeBenchmarkConnection('darkhold_bench', 'mongodb://localhost:27017/darkhold_bench?directConnection=true')
    ).not.toThrow();
    expect(() => assertSafeBenchmarkConnection('darkhold')).toThrow('darkhold_bench');
    expect(() => assertSafeBenchmarkConnection('darkhold_test')).toThrow('darkhold_bench');
    expect(() => assertSafeBenchmarkConnection('')).toThrow('darkhold_bench');
  });
});
