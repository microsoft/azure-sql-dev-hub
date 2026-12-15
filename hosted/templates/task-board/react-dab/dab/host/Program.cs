using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

[assembly: HostingStartup(typeof(TeamBoard.BoardHostingStartup))]

if (args.FirstOrDefault() == "start")
{
    var startupAssembly = typeof(TeamBoard.BoardHostingStartup).Assembly.GetName().Name!;
    var existing = Environment.GetEnvironmentVariable("ASPNETCORE_HOSTINGSTARTUPASSEMBLIES");
    Environment.SetEnvironmentVariable("ASPNETCORE_HOSTINGSTARTUPASSEMBLIES",
        string.IsNullOrEmpty(existing) ? startupAssembly : $"{existing};{startupAssembly}");
}

return Cli.Program.Main(args);

namespace TeamBoard
{
    public sealed class BoardHostingStartup : IHostingStartup
    {
        public void Configure(IWebHostBuilder builder)
        {
            builder.ConfigureServices(services =>
                services.AddTransient<IStartupFilter, BoardCommandStartupFilter>());
        }
    }
}
