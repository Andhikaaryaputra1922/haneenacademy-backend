import { PrismaClient, TryoutSubtest } from "@prisma/client";

type SubtestSeedDef = {
  subtest: TryoutSubtest;
  count: number;
  topics: string[];
  makeQuestion: (index: number, topic: string) => {
    questionText: string;
    explanation: string;
    options: Array<{
      label: string;
      text: string;
      isCorrect: boolean;
      weight: number;
    }>;
  };
};

const TWK_TOPICS = [
  "Pancasila & Ideologi Negara",
  "UUD 1945 & Konstitusi",
  "Bhinneka Tunggal Ika",
  "NKRI & Sejarah Kebangsaan",
  "Integritas & Bela Negara",
  "Bahasa Indonesia Baku",
];

const TIU_TOPICS = [
  "Analogi Verbal",
  "Silogisme & Penalaran Logis",
  "Deret Angka",
  "Aritmatika Sosial & Perbandingan",
  "Penalaran Analitis",
];

const TKP_TOPICS = [
  "Pelayanan Publik",
  "Jejaring Kerja",
  "Sosial Budaya",
  "Teknologi Informasi & Komunikasi",
  "Profesionalisme",
  "Anti Radikalisme",
];

const TWK_BANK_TEMPLATES = [
  {
    q: "Sila Pancasila yang menjadi landasan utama dalam penyelenggaraan musyawarah untuk mencapai mufakat di lembaga pemerintahan adalah...",
    exp: "Sila keempat Pancasila ('Kerakyatan yang dipimpin oleh hikmat kebijaksanaan dalam permusyawaratan/perwakilan') menegaskan prinsip demokrasi permusyawaratan dan pengambilan keputusan secara mufakat.",
    opts: [
      "Ketuhanan Yang Maha Esa",
      "Kemanusiaan yang Adil dan Beradab",
      "Persatuan Indonesia",
      "Kerakyatan yang Dipimpin oleh Hikmat Kebijaksanaan dalam Permusyawaratan/Perwakilan",
      "Keadilan Sosial bagi Seluruh Rakyat Indonesia",
    ],
    ans: 3,
  },
  {
    q: "Pasal dalam UUD 1945 yang mengatur bahwa setiap warga negara berhak dan wajib ikut serta dalam upaya pembelaan negara adalah...",
    exp: "Pasal 27 ayat (3) UUD 1945 menyatakan bahwa setiap warga negara berhak dan wajib ikut serta dalam upaya pembelaan negara.",
    opts: [
      "Pasal 26 ayat (1)",
      "Pasal 27 ayat (3)",
      "Pasal 28A",
      "Pasal 30 ayat (2)",
      "Pasal 31 ayat (1)",
    ],
    ans: 1,
  },
  {
    q: "Semboyan 'Bhinneka Tunggal Ika' pada lambang negara Garuda Pancasila berasal dari kitab Sutasoma karya...",
    exp: "Ungkapan Bhinneka Tunggal Ika Tan Hana Dharma Mangrwa ditulis oleh Mpu Tantular dalam Kakawin Sutasoma pada masa Kerajaan Majapahit.",
    opts: [
      "Mpu Prapanca",
      "Mpu Tantular",
      "Mpu Sedah",
      "Mpu Panuluh",
      "Mpu Gandring",
    ],
    ans: 1,
  },
  {
    q: "Peristiwa Rengasdengklok pada 16 Agustus 1945 dilatarbelakangi oleh keinginan golongan muda agar Soekarno dan Hatta...",
    exp: "Golongan muda mendesak Soekarno dan Hatta segera memproklamasikan kemerdekaan Indonesia tanpa menunggu persetujuan PPKI atau Jepang.",
    opts: [
      "Menunggu hasil sidang PPKI bentukan Jepang",
      "Segera memproklamasikan kemerdekaan Indonesia di luar pengaruh Jepang",
      "Membentuk kabinet presidensial pertama di Jakarta",
      "Menyerahkan kekuasaan kepada tentara Sekutu",
      "Mengadakan perundingan damai dengan Belanda",
    ],
    ans: 1,
  },
  {
    q: "Nilai integritas ASN yang mencerminkan keteguhan menolak segala bentuk gratifikasi meskipun tidak ada pengawas yang melihat adalah...",
    exp: "Kejujuran merupakan nilai inti integritas yang menuntut kesesuaian antara ucapan, aturan, dan perbuatan bahkan tanpa pengawasan eksternal.",
    opts: [
      "Kejujuran",
      "Kompetitif",
      "Fleksibilitas",
      "Loyalitas pribadi",
      "Otoritas",
    ],
    ans: 0,
  },
  {
    q: "Penulisan kata baku sesuai EYD V (PUEBI) yang tepat untuk dokumen resmi kedinasan adalah...",
    exp: "Bentuk baku dalam KBBI adalah 'analisis', 'sistem', 'objektif', 'praktik', dan 'risiko'. Kata 'analisa', 'sistim', 'obyektif', 'praktek', 'resiko' tidak baku.",
    opts: [
      "Analisa sistem informasi",
      "Praktek pelayanan publik",
      "Resiko keterlambatan laporan",
      "Analisis risiko sistem",
      "Obyektifitas penilaian kerja",
    ],
    ans: 3,
  },
];

const SUBTEST_DEFS: SubtestSeedDef[] = [
  {
    subtest: "TWK",
    count: 30,
    topics: TWK_TOPICS,
    makeQuestion: (index, topic) => {
      const tpl = TWK_BANK_TEMPLATES[index % TWK_BANK_TEMPLATES.length];
      const variant = Math.floor(index / TWK_BANK_TEMPLATES.length) + 1;
      const prefix = variant > 1 ? `[Soal Contoh TWK #${index + 1} · ${topic}] ` : `[TWK #${index + 1} · ${topic}] `;
      return {
        questionText: `${prefix}${tpl.q}`,
        explanation: tpl.exp,
        options: tpl.opts.map((text, idx) => ({
          label: String.fromCharCode(65 + idx),
          text,
          isCorrect: idx === tpl.ans,
          weight: idx === tpl.ans ? 5 : 0,
        })),
      };
    },
  },
  {
    subtest: "TIU",
    count: 35,
    topics: TIU_TOPICS,
    makeQuestion: (index, topic) => {
      const kind = index % 5;
      if (kind === 0) {
        const a = 3 + (index % 7);
        const step = 4 + (index % 5);
        const seq = [a, a + step, a + step * 2, a + step * 3, a + step * 4];
        const ans = a + step * 5;
        const wrongs = [ans - 2, ans - 1, ans + 2, ans + 4];
        const opts = [ans, ...wrongs].sort((x, y) => x - y);
        const correctIdx = opts.indexOf(ans);
        return {
          questionText: `[Soal Contoh TIU #${index + 1} · ${topic}] Tentukan bilangan berikutnya dari deret: ${seq.join(", ")}, ...`,
          explanation: `Pola deret aritmatika bertambah tetap +${step} setiap suku. Suku berikutnya adalah ${seq[4]} + ${step} = ${ans}.`,
          options: opts.map((val, idx) => ({
            label: String.fromCharCode(65 + idx),
            text: String(val),
            isCorrect: idx === correctIdx,
            weight: idx === correctIdx ? 5 : 0,
          })),
        };
      }
      if (kind === 1) {
        const workers = 4 + (index % 4);
        const days = 12;
        const targetDays = 6;
        const needed = (workers * days) / targetDays;
        const candidates = [needed - 2, needed, needed + 2, needed + 4, needed - 4].map((v) => Math.max(2, v));
        const unique = Array.from(new Set(candidates));
        while (unique.length < 5) unique.push(needed + unique.length * 3);
        unique.sort((x, y) => x - y);
        const correctIdx = unique.indexOf(needed);
        return {
          questionText: `[Soal Contoh TIU #${index + 1} · ${topic}] Suatu pekerjaan arsip selesai dalam ${days} hari oleh ${workers} orang. Jika pekerjaan harus selesai dalam ${targetDays} hari, berapa orang yang dibutuhkan?`,
          explanation: `Menggunakan perbandingan berbalik nilai: (${workers} × ${days}) / ${targetDays} = ${needed} orang.`,
          options: unique.map((val, idx) => ({
            label: String.fromCharCode(65 + idx),
            text: `${val} orang`,
            isCorrect: idx === correctIdx,
            weight: idx === correctIdx ? 5 : 0,
          })),
        };
      }
      if (kind === 2) {
        return {
          questionText: `[Soal Contoh TIU #${index + 1} · ${topic}] Semua peserta pelatihan SKD wajib membawa kartu ujian. Sebagian peserta pelatihan SKD berasal dari luar kota. Simpulan yang paling tepat adalah...`,
          explanation: "Karena seluruh peserta pelatihan SKD wajib membawa kartu ujian, maka sebagian peserta yang berasal dari luar kota tersebut pasti wajib membawa kartu ujian.",
          options: [
            { label: "A", text: "Semua peserta dari luar kota tidak wajib membawa kartu ujian.", isCorrect: false, weight: 0 },
            { label: "B", text: "Sebagian peserta dari luar kota wajib membawa kartu ujian.", isCorrect: true, weight: 5 },
            { label: "C", text: "Hanya peserta dari luar kota yang membawa kartu ujian.", isCorrect: false, weight: 0 },
            { label: "D", text: "Semua pemilik kartu ujian berasal dari luar kota.", isCorrect: false, weight: 0 },
            { label: "E", text: "Tidak dapat disimpulkan.", isCorrect: false, weight: 0 },
          ],
        };
      }
      if (kind === 3) {
        return {
          questionText: `[Soal Contoh TIU #${index + 1} · ${topic}] PENA : MENULIS = ... : ...`,
          explanation: "Hubungan kata adalah alat dan fungsinya: pena digunakan untuk menulis, sebagaimana kuas digunakan untuk melukis.",
          options: [
            { label: "A", text: "KERTAS : BUKU", isCorrect: false, weight: 0 },
            { label: "B", text: "TINTA : HITAM", isCorrect: false, weight: 0 },
            { label: "C", text: "KUAS : MELUKIS", isCorrect: true, weight: 5 },
            { label: "D", text: "MEJA : KAYU", isCorrect: false, weight: 0 },
            { label: "E", text: "SENI : LUKISAN", isCorrect: false, weight: 0 },
          ],
        };
      }
      const x = 15 + (index % 10);
      const ans = x * 4 + 10;
      const opts = [ans - 10, ans - 4, ans, ans + 6, ans + 12];
      return {
        questionText: `[Soal Contoh TIU #${index + 1} · ${topic}] Jika suatu bilangan bernilai ${x}, maka hasil dari (4 × ${x}) + 10 adalah...`,
        explanation: `Hitung perkalian terlebih dahulu: 4 × ${x} = ${x * 4}, lalu ditambah 10 menjadi ${ans}.`,
        options: opts.map((val, idx) => ({
          label: String.fromCharCode(65 + idx),
          text: String(val),
          isCorrect: idx === 2,
          weight: idx === 2 ? 5 : 0,
        })),
      };
    },
  },
  {
    subtest: "TKP",
    count: 45,
    topics: TKP_TOPICS,
    makeQuestion: (index, topic) => {
      const weightsRotations = [
        [5, 4, 3, 2, 1],
        [3, 5, 4, 1, 2],
        [2, 3, 5, 4, 1],
        [4, 2, 1, 5, 3],
        [1, 3, 2, 4, 5],
      ];
      const weights = weightsRotations[index % weightsRotations.length];
      const scenarioByWeight: Record<number, string> = {
        5: "Segera menindaklanjuti secara profesional sesuai prosedur, mengutamakan kepentingan pelayanan publik, dan berkoordinasi dengan tim terkait.",
        4: "Mencatat kebutuhan dengan rapi lalu menyelesaikan secara bertahap sesuai prioritas tugas setelah berkonsultasi dengan atasan.",
        3: "Menjalankan tugas sesuai standar minimal yang ditetapkan tanpa mengambil inisiatif perbaikan tambahan.",
        2: "Menunda penanganan hingga situasi lebih tenang atau menyerahkan kepada rekan lain yang sedang senggang.",
        1: "Mengabaikan situasi tersebut karena merasa bukan bagian langsung dari tanggung jawab pribadi.",
      };
      return {
        questionText: `[Soal Contoh TKP #${index + 1} · ${topic}] Saat menjalankan tugas pelayanan atau koordinasi kerja, Anda menghadapi kendala mendesak dari masyarakat/rekan kerja sementara tenggat laporan semakin dekat. Sikap terbaik Anda adalah...`,
        explanation: `Dalam aspek ${topic}, ASN dituntut proaktif, berorientasi pada pelayanan prima, kolaboratif, dan tetap menaati prosedur kerja (bobot tertinggi 5).`,
        options: weights.map((w, idx) => ({
          label: String.fromCharCode(65 + idx),
          text: scenarioByWeight[w],
          isCorrect: w === 5,
          weight: w,
        })),
      };
    },
  },
];

export async function seedTryouts(prisma: PrismaClient) {
  console.log("Menyiapkan aturan subtes SKD CPNS...");
  const defaultRules: Array<{ subtest: TryoutSubtest; questionCount: number; correctScore: number; passingGrade: number }> = [
    { subtest: "TWK", questionCount: 30, correctScore: 5, passingGrade: 65 },
    { subtest: "TIU", questionCount: 35, correctScore: 5, passingGrade: 80 },
    { subtest: "TKP", questionCount: 45, correctScore: 5, passingGrade: 166 },
  ];

  for (const rule of defaultRules) {
    await prisma.subtestRule.upsert({
      where: { subtest: rule.subtest },
      update: {},
      create: rule,
    });
  }

  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" } });
  const teacher = await prisma.user.findFirst({ where: { role: "TEACHER" }, orderBy: { createdAt: "asc" } });
  const creator = teacher ?? admin;
  if (!creator) {
    throw new Error("Tidak ditemukan user ADMIN atau TEACHER untuk membuat bank soal dan tryout contoh.");
  }

  const selectedQuestions: Array<{ questionId: string; subtest: TryoutSubtest; orderNumber: number }> = [];
  let globalOrder = 1;
  let createdBankCount = 0;

  for (const def of SUBTEST_DEFS) {
    const existing = await prisma.questionBank.findMany({
      where: { subtest: def.subtest },
      orderBy: { createdAt: "asc" },
      take: def.count,
      select: { id: true },
    });

    const ids = existing.map((q) => q.id);
    const missing = def.count - ids.length;

    if (missing > 0) {
      console.log(`Bank soal ${def.subtest} baru ada ${ids.length}/${def.count}; membuat ${missing} soal contoh...`);
      for (let i = ids.length; i < def.count; i++) {
        const topic = def.topics[i % def.topics.length];
        const generated = def.makeQuestion(i, topic);
        const created = await prisma.questionBank.create({
          data: {
            subtest: def.subtest,
            topic,
            questionText: generated.questionText,
            explanation: generated.explanation,
            isSample: true,
            createdById: creator.id,
            options: {
              create: generated.options.map((opt, idx) => ({
                label: opt.label,
                text: opt.text,
                isCorrect: opt.isCorrect,
                weight: opt.weight,
                orderNumber: idx + 1,
              })),
            },
          },
          select: { id: true },
        });
        ids.push(created.id);
        createdBankCount++;
      }
    }

    for (const qid of ids.slice(0, def.count)) {
      selectedQuestions.push({
        questionId: qid,
        subtest: def.subtest,
        orderNumber: globalOrder++,
      });
    }
  }

  const existingSampleTryout = await prisma.tryout.findFirst({
    where: { title: "Tryout SKD CPNS Nasional #1 (Contoh)" },
    include: { _count: { select: { questions: true } } },
  });

  let tryoutId: string;
  if (!existingSampleTryout) {
    const now = new Date();
    const openAt = new Date(now.getTime() - 60 * 60 * 1000);
    const closeAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

    const createdTryout = await prisma.tryout.create({
      data: {
        title: "Tryout SKD CPNS Nasional #1 (Contoh)",
        description:
          "Simulasi lengkap Seleksi Kompetensi Dasar (SKD) CPNS berstandar BKN terdiri atas 30 soal TWK, 35 soal TIU, dan 45 soal TKP dalam durasi 100 menit.",
        status: "ONGOING",
        access: "FREE",
        openAt,
        closeAt,
        durationMinutes: 100,
        quota: 500,
        createdById: creator.id,
        reviewedById: admin?.id ?? null,
        reviewedAt: admin ? now : null,
        submittedAt: now,
        questions: {
          create: selectedQuestions.map((q) => ({
            questionId: q.questionId,
            subtest: q.subtest,
            orderNumber: q.orderNumber,
          })),
        },
      },
      select: { id: true },
    });
    tryoutId = createdTryout.id;
  } else {
    tryoutId = existingSampleTryout.id;
  }

  const counts = await prisma.tryoutQuestion.groupBy({
    by: ["subtest"],
    where: { tryoutId },
    _count: { _all: true },
  });

  console.log("✅ Seed Tryout SKD selesai:", {
    tryoutId,
    createdBankQuestions: createdBankCount,
    subtestCounts: Object.fromEntries(counts.map((c) => [c.subtest, c._count._all])),
  });

  return { tryoutId, createdBankCount, counts };
}

const isDirectRun = process.argv[1]?.includes("seed-tryouts");
if (isDirectRun) {
  const prisma = new PrismaClient();
  seedTryouts(prisma)
    .catch((err) => {
      console.error("Gagal seed tryout:", err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
