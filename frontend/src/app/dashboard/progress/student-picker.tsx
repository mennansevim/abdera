"use client";

import { Icon } from "@/components/icons";
import type { Student, Teacher } from "@/lib/people";

// Kullanıcı isteği: uzun, kaydırmalı bir liste yerine tek bir combobox. Not ekleme eylemi
// seçili öğrencinin hemen yanında durur - not her zaman o öğrenciye yazılır, sayfa başlığındaki
// bağlamsız bir "+" bunu söylemiyordu. Seçiciler ayrı bir kart değil, sayfa başlığının
// eylemleridir: iki kutu için bir kart boyu yer gelişim çizgisini aşağı itiyordu (BD3).
export function StudentPicker({ students, student, rosters, rosterTeacherId, onRosterChange, onSelect, onAdd }: {
  students: Student[];
  student: Student;
  rosters?: { teacher: Teacher; studentIds: Set<string> }[];
  rosterTeacherId: string;
  onRosterChange: (teacherId: string) => void;
  onSelect: (studentId: string) => void;
  onAdd?: () => void;
}) {
  return (
    <>
      {rosters && rosters.length > 0 && (
        <select
          aria-label="Öğretmen seç"
          value={rosterTeacherId}
          onChange={(event) => onRosterChange(event.target.value)}
          className="field w-full truncate text-sm font-semibold sm:w-auto sm:max-w-[15rem] sm:pr-10"
        >
          <option value="all">Tüm öğretmenler</option>
          {rosters.map(({ teacher, studentIds }) => (
            <option key={teacher.id} value={teacher.id}>
              {teacher.firstName} {teacher.lastName} · {studentIds.size} öğrenci
            </option>
          ))}
        </select>
      )}
      {/* Sr-only span'i saran <label>, tarayıcıda combobox'ın erişilebilir adını
          "Öğrenci seç" yerine SEÇİLİ SEÇENEĞİN metnine ("Kerem Aksoy" gibi) çeviriyordu -
          açık aria-label bu belirsizliği ortadan kaldırıyor. */}
      <select
        aria-label="Öğrenci seç"
        value={student.id}
        onChange={(event) => onSelect(event.target.value)}
        className="field min-w-0 flex-1 truncate text-base font-bold sm:w-auto sm:max-w-xs sm:flex-none sm:pr-10"
      >
        {students.map((option) => (
          <option key={option.id} value={option.id}>
            {option.firstName} {option.lastName}{option.status !== "Active" ? " (pasif)" : ""}
          </option>
        ))}
      </select>
      {onAdd && (
        <button type="button" onClick={onAdd} aria-label="Yeni gelişim notu" className="btn btn-primary shrink-0">
          <Icon name="plus" className="h-4 w-4" />
          <span>Yeni not</span>
        </button>
      )}
    </>
  );
}
