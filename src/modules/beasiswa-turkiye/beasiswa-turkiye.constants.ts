export interface DefinisiBerkas {
  kode: string;
  label: string;
  grup: 'VISA_BERKAS' | 'MUADELE' | 'IFA_KOMISI' | 'MUVAFAKAT' | 'SKCK_RONTGEN' | 'VISA_HASIL';
  khususVisaModule: boolean;
}

export const DEFINISI_BERKAS_TURKIYE: readonly DefinisiBerkas[] = [
  // Grup 5: Hasil Visa (dikontrol BEASISWA_TURKIYE_VISA)
  { kode: 'SCAN_VISA', label: 'Scan Visa (Vize Taranmış Hali)', grup: 'VISA_HASIL', khususVisaModule: true },

  // Grup 8: Penyetaraan Ijazah (Muadele)
  { kode: 'IJAZAH', label: 'Scan Ijazah (Diploma)', grup: 'MUADELE', khususVisaModule: false },
  { kode: 'NILAI_UJIAN_AKHIR', label: 'Scan Nilai Ujian Akhir / SKHUN', grup: 'MUADELE', khususVisaModule: false },
  { kode: 'TRANSKRIP', label: 'Scan Transkrip Nilai', grup: 'MUADELE', khususVisaModule: false },

  // Grup 12: Surat Izin Orang Tua (Muvafakatname)
  { kode: 'MUVAFAKATNAME', label: 'Scan Surat Izin Orang Tua (Muvafakatname)', grup: 'MUVAFAKAT', khususVisaModule: false },

  // Grup 13: SKCK, Foto 4x6 & Rontgen
  { kode: 'FOTO_4X6_MERAH', label: 'Soft Copy Foto 4x6 Latar Merah', grup: 'SKCK_RONTGEN', khususVisaModule: false },
  { kode: 'SKCK', label: 'Scan SKCK (Sabıka Kaydı)', grup: 'SKCK_RONTGEN', khususVisaModule: false },
  { kode: 'RONTGEN', label: 'File Hasil Rontgen (Röntgen Dosyası)', grup: 'SKCK_RONTGEN', khususVisaModule: false },

  // Grup 14: Dokumen Visa (Vize Evrakları)
  { kode: 'KTP_PELAJAR', label: 'KTP Pelajar (Kimlik)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'PASPOR', label: 'Scan Paspor', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'KTP_AYAH', label: 'KTP Ayah (Baba Kimliği)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'KTP_IBU', label: 'KTP Ibu (Anne Kimliği)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'SOFTCOPY_FOTO_BIOMETRIK', label: 'Soft Copy Foto Biometrik', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'SURAT_SEHAT', label: 'Surat Keterangan Sehat (Sağlık Raporu)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'KK', label: 'Kartu Keluarga (Aile Kartı)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'AKTA_KELAHIRAN', label: 'Akta Kelahiran (Doğum Belgesi)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'SURAT_IZIN_WALI', label: 'Surat Izin Wali (Veli Rıza Mektubu)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'MUTASI_REKENING_ORTU', label: 'Mutasi Rekening Orang Tua', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'SURAT_KETERANGAN_YTS', label: 'Surat Keterangan YTS / Yayasan', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'RESERVASI_TIKET', label: 'Bukti Reservasi Tiket (Booking Details)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'ENTRY_FORM_TURKI', label: 'Formulir Masuk Turki — Entry Form (Undertaking Letter)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'PAYMENT_INVOICE', label: 'Bukti Pembayaran (Payment Invoice)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'QUESTION_FOR_TURKIYE', label: 'Kuesioner Turki (Question for Türkiye)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'HISTORY_TRAVEL', label: 'Riwayat Perjalanan Luar Negeri (History Travel)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'TURKISH_LANGUAGE_COURSE_FORM', label: 'Formulir Kursus Bahasa Turki (Turkish Language Course Form)', grup: 'VISA_BERKAS', khususVisaModule: false },
  { kode: 'PASPOR_PENDAMPING', label: 'Salinan Paspor Pendamping (Jika Ada Pendamping)', grup: 'VISA_BERKAS', khususVisaModule: false },

  // Grup 15: Dokumen Pemenuhan Visa (İfa Evrakları - dikontrol BEASISWA_TURKIYE_VISA)
  { kode: 'SKCK_TURKI', label: 'SKCK Bahasa Turki / Terjemahan', grup: 'IFA_KOMISI', khususVisaModule: true },
  { kode: 'SURAT_AKOMODASI_YAYASAN', label: 'Surat Jaminan Sponsor / Akomodasi Yayasan — Taahhütname (Tahutname)', grup: 'IFA_KOMISI', khususVisaModule: true },
  { kode: 'LOA_KURSUS_BAHASA', label: 'Surat Penerimaan / Undangan — LOA (Letter of Acceptance) / Davetiye', grup: 'IFA_KOMISI', khususVisaModule: true },
  { kode: 'REKENING_KORAN_YAYASAN', label: 'Rekening Koran Yayasan (TTD & Stempel Basah Bank)', grup: 'IFA_KOMISI', khususVisaModule: true },
  { kode: 'POLIS_ASURANSI_KESEHATAN', label: 'Polis Asuransi Kesehatan', grup: 'IFA_KOMISI', khususVisaModule: true },
] as const;

export const KODE_BERKAS_VALID = new Set(DEFINISI_BERKAS_TURKIYE.map((b) => b.kode));
export const KODE_BERKAS_KHUSUS_VISA = new Set(
  DEFINISI_BERKAS_TURKIYE.filter((b) => b.khususVisaModule).map((b) => b.kode),
);

/** 16 dokumen upload + 2 field checklist non-file (hardCopyFotoBiometrik & jenisSuratIzinWali) = 18 item */
export const VISA_CHECKLIST_DOCS: readonly string[] = [
  'MUVAFAKATNAME',
  'FOTO_4X6_MERAH',
  'SKCK',
  'RONTGEN',
  'KTP_PELAJAR',
  'PASPOR',
  'KTP_AYAH',
  'KTP_IBU',
  'SOFTCOPY_FOTO_BIOMETRIK',
  'SURAT_SEHAT',
  'KK',
  'AKTA_KELAHIRAN',
  'SURAT_IZIN_WALI',
  'MUTASI_REKENING_ORTU',
  'SURAT_KETERANGAN_YTS',
  'RESERVASI_TIKET',
] as const;
