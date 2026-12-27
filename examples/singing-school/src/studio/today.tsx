import type { StudioPage, StudioProps } from "pakshi/studio";
import { useState } from "react";

import { CHENNAI, dayIn, hoursAfter, timeIn, zoneName } from "../when";
import { classesIn, classToOpen, type Class, type Student } from "./classes";

import "./today.css";

const words = {
  en: {
    noClasses: "No classes today",
    noClassesHint: "A weekly class appears here on its day, with everybody who has booked.",
    choose: "Choose a class",
    calledOff: "Called off",
    calledOffTitle: "This class was called off",
    calledOffHint: "There is no attendance to take.",
    noStudents: "Nobody has booked",
    noStudentsHint: "People can book until an hour before the class starts.",
    until: (from: string, to: string) => `${from} to ${to} in Chennai`,
    count: (present: number, booked: number) => `${present} of ${booked} present`,
    places: (places: number) => (places === 1 ? "1 place" : `${places} places`),
    students: "Students",
    bookedBy: (name: string) => `Booked by ${name}`,
    paid: (amount: string) => `${amount} paid`,
    member: "Free with membership",
    refunded: "Refunded",
    noPayment: "No payment linked",
    present: "Present",
    notMarked: "Not marked",
    mark: "Mark present",
    undo: "Undo",
    outdated: "This register may be out of date",
    retry: "Try again",
  },
  fr: {
    noClasses: "Aucun cours aujourd’hui",
    noClassesHint: "Un cours apparaît ici le jour même, avec toutes les personnes inscrites.",
    choose: "Choisir un cours",
    calledOff: "Annulé",
    calledOffTitle: "Ce cours est annulé",
    calledOffHint: "Il n’y a pas de présence à noter.",
    noStudents: "Aucune inscription",
    noStudentsHint: "On peut s’inscrire jusqu’à une heure avant le début du cours.",
    until: (from: string, to: string) => `De ${from} à ${to} à Chennai`,
    count: (present: number, booked: number) =>
      `${present} sur ${booked} ${present > 1 ? "présents" : "présent"}`,
    places: (places: number) => (places === 1 ? "1 place" : `${places} places`),
    students: "Élèves",
    bookedBy: (name: string) => `Inscription par ${name}`,
    paid: (amount: string) => `${amount} payés`,
    member: "Gratuit avec l’abonnement",
    refunded: "Remboursé",
    noPayment: "Aucun paiement lié",
    present: "Présent",
    notMarked: "Non noté",
    mark: "Noter présent",
    undo: "Annuler",
    outdated: "Ce registre n’est peut-être pas à jour",
    retry: "Réessayer",
  },
};

const countPresent = (students: readonly Student[]) =>
  students.filter(({ present }) => present).length;

function Today({ classes, ...props }: StudioProps & { classes: readonly Class[] }) {
  const { ui, language } = props;
  const text = words[language];
  const [chosen, choose] = useState(() => classToOpen(classes, Date.now())?.id);
  const shown = classes.find(({ id }) => id === chosen) ?? classes[0];
  if (!shown) return <ui.Empty title={text.noClasses}>{text.noClassesHint}</ui.Empty>;
  return (
    <div className="today">
      {classes.length > 1 && (
        <fieldset className="classes">
          <legend className="sr-only">{text.choose}</legend>
          {classes.map(({ id, title, starts, calledOff, students }) => (
            <label key={id}>
              <input
                type="radio"
                name="class"
                className="sr-only"
                checked={id === shown.id}
                onChange={() => choose(id)}
              />
              <span className="time">{timeIn(CHENNAI, starts)}</span>
              <span className="title">{title}</span>
              <span className="count">
                {calledOff && text.calledOff}
                {!calledOff &&
                  (students.length
                    ? text.count(countPresent(students), students.length)
                    : text.noStudents)}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <Register key={shown.id} meeting={shown} {...props} />
    </div>
  );
}

function Register({ meeting, ...props }: StudioProps & { meeting: Class }) {
  const { ui, language } = props;
  const { title, starts, minutes, places, calledOff, students } = meeting;
  const text = words[language];
  const ends = hoursAfter(starts, minutes / 60);
  return (
    <section aria-labelledby="class-title" className="register">
      <header>
        <div>
          <h2 id="class-title">{title}</h2>
          <p>{dayIn(CHENNAI, starts)}</p>
          <p>{text.until(timeIn(CHENNAI, starts), timeIn(CHENNAI, ends))}</p>
          {!calledOff && (
            <p className="tally">
              {students.length > 0 && (
                <strong>{text.count(countPresent(students), students.length)}</strong>
              )}
              <span>{text.places(places)}</span>
            </p>
          )}
        </div>
        {!calledOff && <Window places={places} students={students} />}
      </header>
      {calledOff && <ui.Empty title={text.calledOffTitle}>{text.calledOffHint}</ui.Empty>}
      {!calledOff && !students.length && (
        <ui.Empty title={text.noStudents}>{text.noStudentsHint}</ui.Empty>
      )}
      {!calledOff && students.length > 0 && (
        <ul aria-label={text.students}>
          {students.map((student) => (
            <Row key={student.booking} student={student} starts={starts} {...props} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The window of the music room, with a pane for each place. The light comes in with the students. */
function Window({ places, students }: Pick<Class, "places" | "students">) {
  const present = countPresent(students);
  return (
    <div className="window" aria-hidden>
      {Array.from({ length: places }, (_, place) => (
        <span
          key={place}
          data-place={place < present ? "present" : place < students.length ? "booked" : "free"}
        />
      ))}
    </div>
  );
}

interface RowProps extends StudioProps {
  student: Student;
  starts: Date;
}

function Row({ student, starts, ui, language, staff, openAction }: RowProps) {
  const { money } = ui.useFormat();
  const text = words[language];
  const { booking, student: name, bookedBy, timeZone, present } = student;
  const marks = staff.can("register.mark");
  const theirTime = timeZone ? timeIn(timeZone, starts) : null;

  function payment({ payment: state, paidMinorUnits, currency }: Student) {
    if (state === "Member") return text.member;
    if (state === "Refunded") return text.refunded;
    if (state === "Paid" && currency) return text.paid(money(paidMinorUnits ?? 0, currency));
    return text.noPayment;
  }

  return (
    <li>
      <div className="who">
        <strong>{name}</strong>
        {bookedBy && <span>{text.bookedBy(bookedBy)}</span>}
        {timeZone && theirTime !== timeIn(CHENNAI, starts) && (
          <span>
            {theirTime} {zoneName(timeZone, starts)}
          </span>
        )}
      </div>
      {staff.can("register.payments") && <span className="payment">{payment(student)}</span>}
      <div className="attendance">
        {present ? (
          <ui.Mark tone="good">{text.present}</ui.Mark>
        ) : (
          !marks && <ui.Mark>{text.notMarked}</ui.Mark>
        )}
        {marks && (
          <ui.Button
            label={present ? text.undo : text.mark}
            about={name}
            variant={present ? "quiet" : "outline"}
            onAction={() => openAction("bookings", booking, "attendance", { present: !present })}
          />
        )}
      </div>
    </li>
  );
}

export default {
  label: { en: "Today’s classes", fr: "Cours du jour" },
  needs: "register.read",
  component(props) {
    const { ui, language, useReport } = props;
    const report = useReport("today");
    const text = words[language];
    return (
      <ui.Loaded from={report}>
        {(data) => (
          <>
            {report.error && (
              <ui.Notice
                tone="waiting"
                title={text.outdated}
                actions={[
                  {
                    label: text.retry,
                    onAction: async () => {
                      await report.refetch();
                    },
                  },
                ]}
              >
                {report.error.message}
              </ui.Notice>
            )}
            <Today {...props} classes={classesIn(data)} />
          </>
        )}
      </ui.Loaded>
    );
  },
} satisfies StudioPage;
