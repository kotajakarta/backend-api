import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EmisService } from './emis.service.js';
import { VervalService } from './verval.service.js';

describe('VervalService - Residu & Session Parsing', () => {
  const vervalService = new VervalService();

  it('extractResiduDetail hanya menyimpan kolom qc bermasalah dan mengabaikan kolom Valid / fa-check', () => {
    const row = {
      qc_1: '<i class="fa fa-check text-success" title="Valid"></i>',
      qc_2: '<i class="fa fa-times text-danger" title="NISN Kosong"></i>',
      qc_3: '<span class="badge badge-success">Valid</span>',
      qc_8: '<i class="fa fa-exclamation-triangle text-warning" title="NIK tidak padan Dukcapil"></i>',
      qc_12: '',
    };

    const detail = vervalService.extractResiduDetail(row);
    assert.deepEqual(detail, {
      nisn: 'NISN Kosong',
      nik_dukcapil: 'NIK tidak padan Dukcapil',
    });
  });

  it('extractResiduDetail pada JSON asli VervalPD hanya mengambil kolom text-danger/fa-remove dan merapikan %%', () => {
    const realRow = {
      qc_1: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="NISN dipakai oleh lebih dari 1 orang"><i class="fa fa-remove text-danger"></i></a>',
      qc_2: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Unik"><i class="fa fa-check-square-o text-success"></i></a>',
      qc_3: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Tidak Padan Dukcapil, kemiripan : 100%%"><i class="fa fa-remove text-danger"></i></a>',
      qc_8: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="NIK Ditemukan"><i class="fa fa-check-square-o text-success"></i></a>',
      qc_4: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Tidak Padan Dukcapil, kemiripan : 100%%"><i class="fa fa-remove text-danger"></i></a>',
      qc_5: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Padan Dukcapil, kemiripan : 100%"><i class="fa fa-check-square-o text-success"></i></a>',
      qc_6: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Tidak Padan Dukcapil"><i class="fa fa-remove text-danger"></i></a>',
      qc_7: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Padan Dukcapil, kemiripan : 100%%"><i class="fa fa-check-square-o text-success"></i></a>',
      qc_11: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Unik"><i class="fa fa-check-square-o text-success"></i></a>',
      qc_12: '<a href="javascript:void(0)" data-toggle="tooltip" data-placement="bottom" title="Unik"><i class="fa fa-check-square-o text-success"></i></a>',
    };

    const detail = vervalService.extractResiduDetail(realRow);
    assert.deepEqual(detail, {
      nisn_ganda: 'NISN dipakai oleh lebih dari 1 orang',
      nama: 'Tidak Padan Dukcapil, kemiripan : 100%',
      tempat_lahir: 'Tidak Padan Dukcapil, kemiripan : 100%',
      ibu_kandung: 'Tidak Padan Dukcapil',
    });
  });

  it('parseJsonResponseOrThrow menolak halaman HTML login (sesi expired) dengan status 422 (non-401/502)', () => {
    assert.throws(
      () => vervalService.parseJsonResponseOrThrow('<!DOCTYPE html><html><body>Login VervalPD</body></html>', 'text/html; charset=UTF-8'),
      (err: any) => err?.getStatus?.() === 422,
    );
  });
});

describe('EmisService - Merge & Reconcile Accuracy', () => {
  it('mergeVervalLists membersihkan residuDetail lama jika data live terbaru sudah isResidu=false', () => {
    const service = new EmisService({} as any, {} as any);
    const merged = service.mergeVervalLists(
      [
        {
          pesertaDidikId: 'pd-1',
          nik: '3201010101010001',
          nisn: '0099887766',
          nama: 'Ahmad Fauzi',
          tempatLahir: 'Bandung',
          tanggalLahir: '2010-01-01',
          namaIbuKandung: 'Siti',
          jenisKelamin: 'L',
          isResidu: true,
          residuDetail: { nik_dukcapil: 'NIK belum padan' },
        },
      ],
      [
        {
          pesertaDidikId: 'pd-1',
          nik: '3201010101010001',
          nisn: '0099887766',
          nama: 'Ahmad Fauzi',
          tempatLahir: 'Bandung',
          tanggalLahir: '2010-01-01',
          namaIbuKandung: 'Siti',
          jenisKelamin: 'L',
          isResidu: false,
        },
      ],
    );

    assert.equal(merged.length, 1);
    assert.equal(merged[0].isResidu, false);
    assert.equal(merged[0].residuDetail, undefined);
  });

  it('reconcileWithDatabase menandai butuhTindakan=true jika santri sudah di EMIS tapi BELUM terdaftar di VervalPD', async () => {
    const mockPrisma: any = {
      student: {
        count: async () => 1,
        findMany: async () => [
          {
            id: 'stu-1',
            cabangId: 'c1',
            cabang: { id: 'c1', name: 'Cabang A', alamatProvName: 'Jawa Barat' },
            wilayah: { id: 'w1', name: 'Wilayah 1' },
            biodata: {
              fullName: 'Muhammad Ali',
              nik: '3201010101010001',
              nisn: '0011223344',
              tempatLahir: 'Jakarta',
              tanggalLahir: new Date('2011-05-10'),
              jenisKelamin: 'L',
            },
            siswaFormal: {
              kelasId: 'k1',
              nisn: '0011223344',
              tingkat: '7',
              kelas: { id: 'k1', name: '7-A', tingkat: '7', lembagaMuadalah: { name: 'SPM Wustha' } },
            },
          },
        ],
      },
      komparasiEmisBatch: {
        create: async (args: any) => ({ id: 'batch-1', executedAt: new Date(), ...args.data }),
      },
      komparasiEmis: {
        createMany: async () => ({ count: 1 }),
      },
    };

    const service = new EmisService(mockPrisma, {} as any);
    const result = await service.reconcileWithDatabase({
      resetEmis: true,
      resetVerval: true,
      emisStudents: [
        {
          id: 'emis-1',
          full_name: 'Muhammad Ali',
          nik: '3201010101010001',
          nisn: '0011223344',
          birth_place: 'Jakarta',
          birth_date: '2011-05-10',
        },
      ],
      vervalStudents: [
        {
          pesertaDidikId: 'pd-other',
          nik: '3201010101019999',
          nisn: '9988776655',
          nama: 'Santri Lain',
          tempatLahir: 'Surabaya',
          tanggalLahir: '2011-01-01',
          namaIbuKandung: 'Aminah',
          jenisKelamin: 'L',
          isResidu: false,
        },
      ],
    });

    assert.equal(result.students.length, 1);
    assert.equal(result.students[0].statusEmis, 'TERDAFTAR');
    assert.equal(result.students[0].statusVerval, 'BELUM_TERDAFTAR');
    assert.equal(result.students[0].butuhTindakan, true);
    assert.match(result.students[0].rekomendasiTindakan, /Verval/i);
  });

  it('reconcileWithDatabase tidak mencocokkan kakak-beradik berdasarkan no_kk yang sama', async () => {
    const mockPrisma: any = {
      student: {
        count: async () => 1,
        findMany: async () => [
          {
            id: 'stu-adik',
            cabangId: 'c1',
            cabang: { id: 'c1', name: 'Cabang A' },
            wilayah: { id: 'w1', name: 'Wilayah 1' },
            biodata: {
              fullName: 'Zaid Adik',
              nik: '3201010101017777', // kebetulan sama dengan no_kk kakak di EMIS
              nisn: '',
              tempatLahir: 'Bogor',
              tanggalLahir: new Date('2013-02-02'),
              jenisKelamin: 'L',
            },
            siswaFormal: {
              kelasId: 'k1',
              tingkat: '7',
              kelas: { id: 'k1', name: '7-A', tingkat: '7', lembagaMuadalah: { name: 'SPM Wustha' } },
            },
          },
        ],
      },
      komparasiEmisBatch: {
        create: async (args: any) => ({ id: 'batch-2', executedAt: new Date(), ...args.data }),
      },
      komparasiEmis: {
        createMany: async () => ({ count: 1 }),
      },
    };

    const service = new EmisService(mockPrisma, {} as any);
    const result = await service.reconcileWithDatabase({
      resetEmis: true,
      resetVerval: true,
      emisStudents: [
        {
          id: 'emis-kakak',
          full_name: 'Umar Kakak',
          no_kk: '3201010101017777',
          nik: '',
          nisn: '0055443322',
          birth_place: 'Bogor',
          birth_date: '2010-08-08',
        },
      ],
      vervalStudents: [],
    });

    assert.equal(result.students[0].statusEmis, 'BELUM_TERDAFTAR');
  });

  it('reconcileWithDatabase tetap mendeteksi RESIDU_VERVAL meski item Daftar (ada tgl lahir) dan item Residu (tanpa tgl lahir) masuk terpisah', async () => {
    const mockPrisma: any = {
      student: {
        count: async () => 1,
        findMany: async () => [
          {
            id: 'stu-khairunnisa',
            cabangId: 'c1',
            cabang: { id: 'c1', name: 'Cabang A' },
            wilayah: { id: 'w1', name: 'Wilayah 1' },
            biodata: {
              fullName: 'Khairunnisa Sheza Kazimah Veerik',
              nik: '1371096908130002',
              nisn: '3134900428',
              tempatLahir: 'Padang',
              tanggalLahir: new Date('2013-08-29'),
              jenisKelamin: 'P',
            },
            siswaFormal: {
              kelasId: 'k1',
              nisn: '3134900428',
              tingkat: '7',
              kelas: { id: 'k1', name: '7-A', tingkat: '7', lembagaMuadalah: { name: 'SPM Wustha' } },
            },
          },
        ],
      },
      komparasiEmisBatch: {
        create: async (args: any) => ({ id: 'batch-3', executedAt: new Date(), ...args.data }),
      },
      komparasiEmis: {
        createMany: async () => ({ count: 1 }),
      },
    };

    const service = new EmisService(mockPrisma, {} as any);
    const result = await service.reconcileWithDatabase({
      resetEmis: true,
      resetVerval: true,
      emisStudents: [],
      vervalStudents: [
        // Item dari json_data_siswa (punya tanggalLahir, isResidu: false)
        {
          pesertaDidikId: 'EAA2F906-647C-4CA3-BB6E-001AC61F34D4',
          nik: '1371096908130002',
          nisn: '3134900428',
          nama: 'Khairunnisa Sheza Kazimah Veerik',
          tempatLahir: 'Padang',
          tanggalLahir: '2013-08-29',
          namaIbuKandung: 'Ibu',
          jenisKelamin: 'P',
          isResidu: false,
        },
        // Item dari json_residu (TIDAK punya tanggalLahir, isResidu: true)
        {
          pesertaDidikId: 'EAA2F906-647C-4CA3-BB6E-001AC61F34D4',
          nik: '1371096908130002',
          nisn: '3134900428',
          nama: 'Khairunnisa Sheza Kazimah Veerik',
          tempatLahir: '',
          tanggalLahir: '',
          namaIbuKandung: '',
          jenisKelamin: '',
          isResidu: true,
          residuDetail: { nisn_ganda: 'NISN dipakai oleh lebih dari 1 orang' },
        },
      ],
    });

    assert.equal(result.students[0].statusVerval, 'RESIDU_VERVAL');
    assert.equal(result.students[0].residuDetail?.nisn_ganda, 'NISN dipakai oleh lebih dari 1 orang');
  });
});
