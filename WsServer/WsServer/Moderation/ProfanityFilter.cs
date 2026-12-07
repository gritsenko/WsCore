using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace WsServer.Moderation;

/// <summary>
/// Finds obscene words (Russian мат, its transliteration and the common English ones) in
/// a chat message, a name or a profile text. The server has minors on it, so a message
/// that contains one is refused (not masked) where the channel has the filter on, and a
/// name / "about" text never may.
///
/// How: the text is cut into words and each word is looked at in a few normalized forms —
/// lower case, ё → е, invisible characters gone, letter runs collapsed ("хууууй"), Latin
/// look-alikes and digits read as Cyrillic in a word that mixes them ("xуй", "6ля") —
/// against word roots. The roots are anchored where a bare root would hit ordinary words
/// ("еб" is in "хлеб", "небо", "тебе"; "бля" in "корабля"; "сук" is a branch), and the
/// few ordinary words a root still hits are exceptions ("застрахуй"). Obfuscation by
/// separators is undone where it is plainly that: single letters with spaces between them
/// ("х у й") and words cut by punctuation into short pieces ("х.у.й", "пиз-да").
///
/// A speed bump, like the link check: it stops the casual and the lazy, not the
/// determined (a self-censored "х*й" stays allowed — it is already censored).
/// </summary>
public static partial class ProfanityFilter
{
    /// <summary>True if the text contains an obscene word.</summary>
    public static bool Contains(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
            return false;
        foreach (var word in Words(Prepare(text)))
        {
            if (IsObscene(word))
                return true;
        }
        return false;
    }

    // ---- words ------------------------------------------------------------------------

    // Lower case, ё → е, without format characters (zero-width spaces / joiners) and
    // combining marks (stress marks, "й" built from "и" + breve is composed first).
    private static string Prepare(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var ch in text.Normalize(NormalizationForm.FormC))
        {
            var category = char.GetUnicodeCategory(ch);
            if (category is UnicodeCategory.Format or UnicodeCategory.NonSpacingMark or UnicodeCategory.EnclosingMark)
                continue;
            var lower = char.ToLowerInvariant(ch);
            sb.Append(lower == 'ё' ? 'е' : lower);
        }
        return sb.ToString();
    }

    private static bool IsWordChar(char ch) => char.IsLetterOrDigit(ch) || ch is '@' or '$';

    // Every word of the text, plus the joined forms of plainly obfuscated ones.
    private static IEnumerable<string> Words(string text)
    {
        var singles = new StringBuilder(); // a run of one-letter chunks: "х у й"
        var singleCount = 0;
        foreach (var chunk in text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            var pieces = SplitPieces(chunk);
            if (pieces.Count == 1 && pieces[0].Length == 1)
            {
                singles.Append(pieces[0]);
                singleCount++;
                continue;
            }
            if (singleCount >= 3)
                yield return singles.ToString();
            singles.Clear();
            singleCount = 0;

            foreach (var piece in pieces)
                yield return piece;
            // "х.у.й", "пиз-да": cut into pieces at least one of which is tiny.
            if (pieces.Count > 1 && pieces.Any(p => p.Length <= 2))
                yield return string.Concat(pieces);
        }
        if (singleCount >= 3)
            yield return singles.ToString();
    }

    private static List<string> SplitPieces(string chunk)
    {
        var pieces = new List<string>();
        var current = new StringBuilder();
        foreach (var ch in chunk)
        {
            if (IsWordChar(ch))
            {
                current.Append(ch);
                continue;
            }
            if (current.Length > 0)
                pieces.Add(current.ToString());
            current.Clear();
        }
        if (current.Length > 0)
            pieces.Add(current.ToString());
        return pieces;
    }

    // ---- one word ---------------------------------------------------------------------

    private static bool IsObscene(string word)
    {
        // Digits are read as letters ("6ля"), but may also be just stuck on ("сука1").
        if (word.Any(c => !char.IsLetter(c)))
        {
            var letters = new string(word.Where(char.IsLetter).ToArray());
            if (letters.Length > 0 && letters != word && IsObsceneWord(letters))
                return true;
        }
        return IsObsceneWord(word);
    }

    private static bool IsObsceneWord(string word)
    {
        if (word.Length < 3 && word != "еб")
            return false;

        var hasCyrillic = word.Any(IsCyrillic);
        var hasLatin = word.Any(IsLatin);
        if (!hasCyrillic && !hasLatin)
            return false; // digits only

        if (hasCyrillic)
        {
            // A Cyrillic word with Latin letters / digits in it: read them as Cyrillic,
            // both as look-alikes ("xyй", "6ля") and as transliteration ("hуй").
            foreach (var form in Forms(word, LookAlikes))
                if (IsRussianObscene(form))
                    return true;
            if (hasLatin)
            {
                foreach (var form in Forms(word, Translit))
                    if (IsRussianObscene(form))
                        return true;
            }
            return false;
        }

        // Latin only: English, and Russian written in Latin letters.
        foreach (var form in Forms(word, LatinLeet))
            if (LatinPattern().IsMatch(form))
                return true;
        return false;
    }

    // The word with the map applied, and that collapsed ("хууууй" → "хуй").
    private static IEnumerable<string> Forms(string word, IReadOnlyDictionary<char, char> map)
    {
        var mapped = string.Create(word.Length, (word, map), static (span, state) =>
        {
            for (var i = 0; i < span.Length; i++)
                span[i] = state.map.TryGetValue(state.word[i], out var c) ? c : state.word[i];
        });
        yield return mapped;
        var collapsed = Collapse(mapped);
        if (collapsed != mapped)
            yield return collapsed;
    }

    private static string Collapse(string word)
    {
        var sb = new StringBuilder(word.Length);
        foreach (var ch in word)
        {
            if (sb.Length == 0 || sb[^1] != ch)
                sb.Append(ch);
        }
        return sb.ToString();
    }

    private static bool IsRussianObscene(string word)
        => RussianPattern().IsMatch(word) && !RussianExceptions().IsMatch(word);

    private static bool IsCyrillic(char ch) => ch is >= 'а' and <= 'я' or 'ё';
    private static bool IsLatin(char ch) => ch is >= 'a' and <= 'z';

    // ---- maps -------------------------------------------------------------------------

    // What a Latin letter / digit looks like in a Cyrillic word.
    private static readonly Dictionary<char, char> LookAlikes = new()
    {
        ['a'] = 'а', ['b'] = 'в', ['c'] = 'с', ['e'] = 'е', ['h'] = 'н', ['k'] = 'к', ['m'] = 'м',
        ['n'] = 'п', ['o'] = 'о', ['p'] = 'р', ['r'] = 'г', ['t'] = 'т', ['u'] = 'и', ['x'] = 'х',
        ['y'] = 'у',
        ['0'] = 'о', ['1'] = 'и', ['3'] = 'з', ['4'] = 'ч', ['6'] = 'б', ['@'] = 'а', ['$'] = 'с',
    };

    // What a Latin letter stands for in a Cyrillic word written half in transliteration.
    private static readonly Dictionary<char, char> Translit = new()
    {
        ['a'] = 'а', ['b'] = 'б', ['c'] = 'с', ['d'] = 'д', ['e'] = 'е', ['f'] = 'ф', ['g'] = 'г',
        ['h'] = 'х', ['i'] = 'и', ['j'] = 'й', ['k'] = 'к', ['l'] = 'л', ['m'] = 'м', ['n'] = 'н',
        ['o'] = 'о', ['p'] = 'п', ['r'] = 'р', ['s'] = 'с', ['t'] = 'т', ['u'] = 'у', ['v'] = 'в',
        ['x'] = 'х', ['y'] = 'у', ['z'] = 'з',
        ['0'] = 'о', ['1'] = 'и', ['3'] = 'з', ['4'] = 'ч', ['6'] = 'б', ['@'] = 'а', ['$'] = 'с',
    };

    // Digits and symbols standing for letters in a Latin word.
    private static readonly Dictionary<char, char> LatinLeet = new()
    {
        ['0'] = 'o', ['1'] = 'i', ['3'] = 'e', ['4'] = 'a', ['5'] = 's', ['7'] = 't', ['@'] = 'a', ['$'] = 's',
    };

    // ---- roots ------------------------------------------------------------------------

    // Anchored (^) where the bare root is part of ordinary words.
    [GeneratedRegex("""
        ху[йеияю]                               # хуй, хуе(сос), охуеть, нахуя, хуи, хуюшки
        | п[иеы]зд | пизж                        # пизда, пиздец, спиздил, спизжу
        | ^(?:за|на|у|по|до|вы|при|про|пере|недо|о|от|раз|рас|долбо|долба|мозго)?еб   # ебать, заебал, уебок, долбоеб
        | [ъь]еб                                 # съебать, въебал, разъеб, подъебка
        | ^йоб                                   # йобаный
        | бляд | ^бля(?![хш])                    # блядь, выблядок, бля, блять (не бляха)
        | ^с[уy]к(?:а|и|е|у|ой|ам|ами|ах|ин|ина|ины|ину|ином)$   # сука (сук — ветка)
        | ^сучар
        | ^муд(?:ак|ач|ил|о|ень|ищ)              # мудак, мудила, мудозвон (не мудрый)
        | п[иеы]д[оа]р | пидр | ^педик(?:и|а|у|ом|ов)?$          # пидор, пидорас (не педикюр)
        | залуп | шлюх | шалав | г[ао]ндон | дроч | ^манд(?:а|ы|у|ой|е)$
        | жоп | мраз[ьи]
        """, RegexOptions.IgnorePatternWhitespace | RegexOptions.CultureInvariant)]
    private static partial Regex RussianPattern();

    // Ordinary words a root above still hits.
    [GeneratedRegex("страху|скипидар", RegexOptions.CultureInvariant)]
    private static partial Regex RussianExceptions();

    [GeneratedRegex("""
        f+u*c+k | phuck | ^fuk | ^fck | shit | bitch | cunt | whore | slut | asshole
        | nigg(?:er|a|az) | ^fag(?:s|got|gots)?$
        | blya | bljat | bliat | pizd | pezd | nahu[iyj] | ^[hx][uy](?:[iyju]|e[vt])
        | ^(?:za|na|u|po|do|vy|pro|pere|dolbo)?eb(?:at|al|an|ash|ut|uch|lan|lo|nu) | ^yob | ^suk(?:a|i)$
        | pid[oa]r | pidr | mudak | mudil | zalup | shluh | gandon | gondon
        """, RegexOptions.IgnorePatternWhitespace | RegexOptions.CultureInvariant)]
    private static partial Regex LatinPattern();
}
