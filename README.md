# Outreach

A website for teachers that finds the students who need a check-in. Upload a gradebook CSV and a class roster CSV, and Outreach:

- Works out the **% of students passing and failing**, based on each student's overall score
- Finds **zeros**: assignments not attempted or overdue (score of 0, or marked Missing)
- Finds **failing assignments** (scored above 0 but below the passing score, 70% by default)
- Builds an **outreach list** with each student's email and phone numbers from the roster, sorted by priority:
  - **High**: failing overall
  - **Medium**: passing, but has zeros (not attempted / overdue)
  - **Low**: passing, with low assignment scores
- Shows each student's **next assignment to submit**: the first assignment in course order with a zero or no score yet (excused work is skipped). Buzz exports activities in course order, which is what makes this work.
- Ready-made lists: **Needs outreach**, **Failing overall**, **Passing overall**, **On pace: no zeros**, **Has zeros**, **Has failing assignments**, **All students**
- **On pace** list for congratulating students with no zeros, sorted by overall score.
- **Assignments chart** shows every assignment, ordered by most follow-up or in course order. Ones with no scores yet are labeled "not graded yet".
- **Overall score range**: type a range such as 10 to 30% (both ends included) to list only students in it, or click a bar in the Overall scores chart. It works with every list, the By assignment view, Copy emails and Download.
- **By assignment** view: pick one assignment (or all of them) to list the students who scored above 0 and below the passing score, lowest first, kept separate from zeros. You can switch to zeros only, or both, and sort by student, score or overall grade. Clicking an assignment in the chart opens this view.
- Exports the list as a CSV, copies all emails for BCC, and prints

**Privacy:** student data never leaves the teacher's computer. Files are read in the browser and are never uploaded or stored. Only the teacher's passing score setting is remembered in their browser.

## Exporting from Buzz and Genius

**Gradebook (Buzz):** open the course → **Gradebook** → wrench (tools) icon → **Export scores**, with these settings:

| Setting | Choose |
|---|---|
| Student information | First name, Last name, External ID, Email |
| Course grade | Include, as Percent |
| Activity identifier | Title |
| Activity score | Percent |
| Activity selection | All |
| Subtotals | Do not include |
| All non-gradable activities | Do not include |

Use percentages, not points: with weighted grading, Buzz's points export can come out on a 0–100 weight scale instead of each activity's real points. CSV or .txt both work.

**Roster (Genius):** export the class list with these columns:

| | Columns |
|---|---|
| Student | ID, Name, Preferred name, Phone |
| Guardian | Guardian1Firstname, Guardian1Phone, Guardian1Email |

The Buzz External ID is matched to the Genius ID (exact). "Phone" is shown as the student's number and Guardian 1's phone and email are shown with the guardian's first name. When a student has no phone, the list notes "No student number" and still shows the guardian's.

## Files it understands

**Gradebook:** Buzz score exports, plus exports from Canvas, Google Classroom and most other systems, or a simple spreadsheet with one row per student and one column per assignment.
- Points are converted to percentages when there's a "Points Possible" row (Canvas) or the points are in the headers, like `Quiz 1 (20 pts)` or `Lab (out of 10)`. Otherwise scores are read as percentages.
- `0`, `M` or `Missing` count as a zero (not attempted / overdue). Blank cells are treated as not graded yet, and `EX` or `Excused` is ignored.
- If there's no overall score column, the overall score is calculated from the assignments.

**Roster:** any CSV with student names, plus any email and phone columns (student, parent or guardian). Students are matched first by ID (the Buzz **External ID** against the Genius **ID**, which is exact), then by username or email, and by name otherwise. A line at the top of the dashboard shows how many were matched each way. Name matching also uses the Genius **Preferred Name** column (or "Preferred First Name", "Nickname", "Goes By"), so a student listed in Buzz as "Jon Smith" matches "Jonathan Smith" with preferred name "Jon" ("Last, First" and "First Last" both work).

If anything is detected wrong, click **Check columns** on the dashboard to fix it.

## Works on

Chromebooks, Windows PCs and Macs, in any up-to-date Chrome, Edge, Safari or Firefox. Files can be Excel (.xlsx), CSV or .txt.

- **Chromebook:** files are in the Files app → Downloads. If a roster opens in Google Sheets, use File → Download → Microsoft Excel (.xlsx) or CSV first.
- **Windows:** files are in File Explorer → Downloads. Older .xls files need File → Save As → Excel Workbook (.xlsx) or CSV in Excel.
- **Mac:** files are in Finder → Downloads. Numbers files need File → Export To → Excel or CSV. On an older Mac that can't update Safari, use Chrome.

After an update, reload with Ctrl+Shift+R (Cmd+Shift+R on a Mac).

## Run it locally

Open `index.html` in a browser. There's no build step and nothing to install.

## Publish on GitHub Pages

1. Create a new repository on GitHub named `outreach`.
2. Upload these files (Add file → Upload files), or push them with git:
   ```bash
   git init
   git add .
   git commit -m "Outreach: gradebook to outreach list"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/outreach.git
   git push -u origin main
   ```
3. In the repository go to **Settings → Pages**, set **Source** to "Deploy from a branch", choose `main` and `/ (root)`, and save.
4. After a minute or two the site is live at `https://YOUR-USERNAME.github.io/outreach/`.

**Never commit real gradebooks or rosters to the repository.** It's public. Only the made-up sample files belong there.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure |
| `style.css` | Styling, including dark mode and print layout |
| `app.js` | File reading, column detection, grade rules, charts, outreach list |
| `sample-gradebook.csv`, `sample-roster.csv` | Made-up example files for trying the site |
