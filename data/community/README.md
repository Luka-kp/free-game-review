# Openings from players

Every `.pgn` file in this folder ships with the app for everyone.

1. In the app: **Openings → Add your own**. Play the moves for both sides, name the opening
   and the variation, and write a line about the idea. Notes on single moves are welcome.
2. Open it, press **Share** and **Copy text**.
3. Save the text here as `your-opening.pgn` and open a pull request.

A file can hold several lines, one after the other:

```
[Opening "Alien Gambit"]
[Variation "Black plays 7...e6"]
[Side "White"]
[Level "2"]
[Note "Black makes room for the king, so bring the bishop out fast."]
[Author "YourName"]

1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nf6 5. Ng5 h6 6. Nxf7 Kxf7
7. Nf3 {Heading for e5.} e6 *
```

- `Opening` (needed): an opening the app already has gets the line as a new variation. A new
  name makes a new opening.
- `Side`: who the line is for, `White` or `Black`.
- `Level`: `1` beginner, `2` intermediate, `3` advanced.
- `Idea`: for a new opening, its main idea in a sentence or two. Without it, the first
  line's `Note` is used.
- `Author`: shown with the line.

`npm run openings` checks every move and says which file has a mistake.
