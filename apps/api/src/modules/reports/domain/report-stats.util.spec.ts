import {
  computeAttainmentPct,
  computeAverage,
  computePercentile,
  createCsvStream,
  sanitizeCsvCell,
} from './report-stats.util';

describe('report-stats.util (S3.4)', () => {
  it('computes exact median, p90, average and SLA attainment percentages', () => {
    expect(computePercentile([], 50)).toBeNull();
    expect(computePercentile([1200], 50)).toBe(1200);
    expect(computePercentile([1000, 3000, 2000], 50)).toBe(2000);
    expect(computePercentile([1000, 2000, 3000, 4000], 50)).toBe(2500);
    expect(computePercentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90)).toBe(91);
    expect(computeAverage([100, 200, 300])).toBe(200);
    expect(computeAttainmentPct(0, 0)).toBeNull();
    expect(computeAttainmentPct(7, 1)).toBe(85.7);
  });

  it('neutralizes CSV formula injection payloads and streams RFC 4180 rows', async () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('  =HYPERLINK("http://evil")')).toBe(`"'  =HYPERLINK(""http://evil"")"`);
    expect(sanitizeCsvCell('hello, "world"')).toBe('"hello, ""world"""');

    const stream = createCsvStream(
      ['name', 'note'],
      [
        ['Alice', '=1+1'],
        ['Bob, Jr.', 'Normal text'],
      ],
    );

    const chunks: string[] = [];
    for await (const chunk of stream) {
      chunks.push(String(chunk));
    }
    expect(chunks.join('')).toBe('name,note\r\nAlice,\'=1+1\r\n"Bob, Jr.",Normal text\r\n');
  });
});
