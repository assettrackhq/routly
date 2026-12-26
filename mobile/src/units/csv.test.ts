import { describe, expect, it } from 'vitest';
import { importRows, parseCsv, suggestedColumns } from './csv';

const columns = (headers: string[]) => suggestedColumns(headers);

describe('unit CSV import', () => {
  it('handles a BOM, non-Latin names, quoted commas and doubled quotes', () => {
    const table = parseCsv('\uFEFFident,name,plate\n007,"Авто, ""Север""","AB, 1"');
    expect(table).toEqual({
      headers: ['ident', 'name', 'plate'],
      rows: [['007', 'Авто, "Север"', 'AB, 1']],
    });
    expect(importRows(table, columns(table.headers))).toEqual([
      { ident: '007', name: 'Авто, "Север"', plate: 'AB, 1' },
    ]);
  });

  it('detects semicolons and preserves quoted newlines', () => {
    const table = parseCsv('Device ID;Name;Model\n123456;Cam 1;"Heavy\nTruck"');
    expect(importRows(table, columns(table.headers))).toEqual([
      { ident: '123456', name: 'Cam 1', model: 'Heavy\nTruck' },
    ]);
  });

  it('selects the delimiter from the header, not separators in later values', () => {
    const table = parseCsv('ident,name\n007,North;East;South;West');
    expect(table).toEqual({ headers: ['ident', 'name'], rows: [['007', 'North;East;South;West']] });
    expect(importRows(table, columns(table.headers))).toEqual([
      { ident: '007', name: 'North;East;South;West' },
    ]);
  });

  it('maps common device labels and all supported typed fields', () => {
    const table = parseCsv(
      'IMEI,Protocol,Unit,Registration plate,Model,Cameras,Unit group\n123456789012345,teltonika,Truck,AA1,FMB,0,Дальний',
    );
    expect(importRows(table, columns(table.headers))).toEqual([
      {
        ident: '123456789012345',
        protocol: 'teltonika',
        name: 'Truck',
        plate: 'AA1',
        model: 'FMB',
        cameraChannels: 0,
        group: 'Дальний',
      },
    ]);
  });

  it('leaves optional empty cells out instead of erasing existing fields', () => {
    const table = parseCsv('ident,name,plate,model,cameraChannels,group\n007,,,,,');
    expect(importRows(table, columns(table.headers))).toEqual([{ ident: '007' }]);
  });

  it('supports manual mapping and refuses unusable typed rows without echoing their contents', () => {
    const table = parseCsv('vehicle,kind,wheels\n007,teltonika,2.5');
    const mapping = { ...columns(table.headers), ident: 0, protocol: 1, cameraChannels: 2 };
    expect(() => importRows(table, mapping)).toThrow(
      'Row 2: camera channels must be a whole number.',
    );
    expect(() => importRows(table, { ...mapping, protocol: null })).toThrow(
      'Row 2: camera channels must be a whole number.',
    );
    expect(() =>
      importRows(parseCsv('vehicle,kind\n007,other'), { ...mapping, cameraChannels: null }),
    ).toThrow('Row 2: protocol must be jt808, teltonika or n9m.');
    expect(() => importRows(parseCsv('name\nSecret fleet'), columns(['name']))).toThrow(
      'Choose the Device ID column.',
    );
  });

  it('refuses malformed and empty lists without exposing CSV text', () => {
    expect(() => parseCsv('ident,name\n007,"Unclosed')).toThrow('unclosed quoted value');
    expect(() => importRows(parseCsv('ident\n'), { ...columns(['ident']) })).toThrow(
      'no unit rows',
    );
    expect(() => parseCsv('')).toThrow('Paste a CSV header');
  });
});
