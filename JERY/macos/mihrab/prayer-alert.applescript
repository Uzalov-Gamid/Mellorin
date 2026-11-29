on run arguments
    set prayerName to item 1 of arguments
    set prayerTime to item 2 of arguments
    display notification (prayerName & " · " & prayerTime & " МСК") with title "Время намаза"
end run
