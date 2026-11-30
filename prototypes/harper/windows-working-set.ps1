param([Parameter(Mandatory)][string]$ProcessIds)
$ErrorActionPreference = 'Stop'
# Read the current working sets directly. PerfProc's cached process list can
# miss workers whose lifetime is shorter than its refresh interval.
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class ResidentPages {
    [DllImport("psapi.dll", SetLastError=true)]
    static extern bool QueryWorkingSet(IntPtr process, IntPtr buffer, int size);

    public static long[] Measure(Process process) {
        int size = checked((int)(process.WorkingSet64 / Environment.SystemPageSize + 1024) * IntPtr.Size);
        for (;;) {
            IntPtr buffer = Marshal.AllocHGlobal(size);
            try {
                if (QueryWorkingSet(process.Handle, buffer, size)) {
                    long pages = Marshal.ReadIntPtr(buffer).ToInt64(), privatePages = 0, exclusivePages = 0;
                    for (int i = 1; i <= pages; i++) {
                        long flags = Marshal.ReadIntPtr(buffer, checked(i * IntPtr.Size)).ToInt64();
                        bool isPrivate = (flags & 0x100) == 0;
                        if (isPrivate) privatePages++;
                        if (isPrivate || ((flags >> 5) & 7) == 1) exclusivePages++;
                    }
                    return new long[] {pages * Environment.SystemPageSize, privatePages * Environment.SystemPageSize, exclusivePages * Environment.SystemPageSize};
                }
                int error = Marshal.GetLastWin32Error();
                if (error != 24) throw new Win32Exception(error);
                size = checked(size * 2);
            } finally { Marshal.FreeHGlobal(buffer); }
        }
    }
}
'@
$rows = foreach ($number in $ProcessIds.Split(',')) {
    $p = Get-Process -Id ([int]$number)
    try {
        $bytes = [ResidentPages]::Measure($p)
        [PSCustomObject]@{IDProcess=$p.Id; WorkingSet=$bytes[0]; WorkingSetPrivate=$bytes[1]; ExclusiveResident=$bytes[2]; PrivateBytes=$p.PrivateMemorySize64}
    } finally { $p.Dispose() }
}
$rows | ConvertTo-Json -Compress
