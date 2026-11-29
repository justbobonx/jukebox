var MP3_CHUNK = 65536;	//bytes read past id3v2 for mp3 length

$( document ).ready(function() {
   lib_onLoad();
});


function lib_onLoad()
{
	var TAG_LOADS = 4;	//tag reads at once
	var TAG_BATCH = 500;	//tag reads per transaction and save
	var LIST_MAX = 500;	//most songs shown in the list
	var SEARCH_MS = 150;	//typing pause before searching
	var BLANK_ART = "./swirls/base/blank_d.png";	//no-art cover image
	var WHO_COLS = [ "#993333", "#338833", "#3333bb", "#9922aa" ];	//same as the player drop boxes
	
	var SQL = null;
	var db = null;
	var main = null;	//main music folder
	var saved_h = null;	//folder from last time, waiting for a click to allow it
	
	var busy = false;
	var last_save = "";
	
	var list_rows = [];
	var list_match = 0;	//songs matching the current filter
	var list_groups = [];	//group headers matching the current filter
	var grp_all_collapsed = false;
	var grp_flipped = Object.create(null);
	var panel_song_id = null;
	var panel_req = 0;
	var panel_art_url = "";
	var scan_tops = [];	//top folders shown in the scan checklist
	var scan_initial = false;	//true when the checklist opened for a new db
	var folder_paths = {};	//folder id to path
	var search_timer = null;
	
	$(document).on("keydown", function(evt)
	{
		if( busy ){
			evt.preventDefault();
			evt.stopPropagation();
		}else
		if( evt.key=="Escape" && $("#lib_scan_dlg").is(":visible") ){
			cancel_scan_dlg();
		}
	});
	
	function show_busy( msg, pct )
	{
		busy = true;
		if( document.activeElement && document.activeElement.blur ){  document.activeElement.blur();  }
		$("#lib_overlay_msg").text( msg );
		$("#lib_prog_fill").css( "width", (pct || 0)+"%" );
		$("#lib_overlay").css( "display", "flex" );
	}
	
	function hide_busy()
	{
		busy = false;
		$("#lib_overlay").hide();
	}
	
	
	// who's browsing ///////////
	
	var lib_who = $("#lib_who");
	var who = parseInt( $.cookie("lib_who") || 0 ) || 0;
	set_who( who );
	lib_who.on("change", function()
	{
		set_who( parseInt(this.value) );
		lib_who.blur();
	});
	
	function set_who(w)
	{
		who = w;
		lib_who.val( who );
		lib_who.css( "background", WHO_COLS[who] );
		$.cookie( "lib_who", who, { expires: 3650 } );
	}
	
	function status(s)
	{
		$("#lib_status").text(s);
	}
	
	
	// opening the folder ///////////
	
	if( !window.showDirectoryPicker ){
		status( "this browser can't open folders" );
		return;
	}
	
	jdb_load_handle( function(h)
	{
		if( !h ){
			show_pick( null );
			return;
		}
		jdb_check_perm( h, "readwrite", false, function(ok)
		{
			if( ok ){
				start( h );
			}else{
				show_pick( h );
			}
		});
	});
	
	function show_pick(h)
	{
		saved_h = h;
		$("#lib_main").hide();
		$("#lib_pick").show();
		if( h ){
			$("#btn_lib_open").text( "open "+h.name ).show();
		}else{
			$("#btn_lib_open").hide();
		}
	}
	
	//allowing a saved folder needs a click
	$("#btn_lib_open").on("click", function()
	{
		if( !saved_h ){  return;  }
		jdb_check_perm( saved_h, "readwrite", true, function(ok)
		{
			if( ok ){
				start( saved_h );
			}else{
				status( "not allowed, pick the folder again" );
			}
		});
	});
	
	$("#btn_lib_pick").on("click", function()
	{
		window.showDirectoryPicker( { mode: "readwrite" } ).then( function(h)
		{
			jdb_check_perm( h, "readwrite", true, function(ok)
			{
				if( ok ){
					start( h );
				}else{
					status( "need permission to save the library" );
				}
			});
		}, function(err)
		{
			console.log( "lib: pick canceled", err );
		});
	});
	
	function start(h)
	{
		main = h;
		jdb_dirs = {};
		$("#lib_pick").hide();
		status( "loading library..." );
		
		initSqlJs( { locateFile: function(f){  return f;  } } ).then( function(S)
		{
			SQL = S;
			jdb_open( SQL, main, function(d, is_new, err)
			{
				if( err ){
					status( "can't open the library: "+err+", pick the main music folder" );
					main = null;
					show_pick( null );
					return;
				}
				db = d;
				//only a folder that opened is remembered
				jdb_save_handle( main );
				status( "" );
				$("#lib_main").show();
				if( is_new ){
					scan( true );
				}else{
					run_pending_tags( function()
					{
						refresh_all();
					});
				}
			});
		}, function(err)
		{
			status( "sql.js failed to load: "+err );
		});
	}
	
	//player asks for a song file
	function lib_get_file( path, doneFunc )
	{
		if( !main ){  doneFunc(null);  return;  }
		jdb_resolve( main, path, doneFunc );
	}
	window.lib_get_file = lib_get_file;
	
	
	// scan ///////////
	
	$("#btn_lib_scan").on("click", function()
	{
		scan( false );
	});
	
	$("#btn_scan_all").on("click", function()
	{
		$("#lib_scan_list input").prop( "checked", true );
	});
	
	$("#btn_scan_none").on("click", function()
	{
		$("#lib_scan_list input").prop( "checked", false );
	});
	
	$("#btn_scan_cancel").on("click", function()
	{
		cancel_scan_dlg();
	});
	
	$("#btn_scan_go").on("click", function()
	{
		var picked = [];
		var picked_names = [];
		var hide_names = [];
		$("#lib_scan_list input").each( function()
		{
			var t = scan_tops[ $(this).data("i") ];
			if( !t ){  return;  }
			if( $(this).prop("checked") ){
				picked.push( t );
				picked_names.push( t.name );
			}else{
				hide_names.push( t.name );
			}
		});
		$("#lib_scan_dlg").hide();
		scan_initial = false;
		jdb_set_scan_folders( db, picked_names );
		run_scan( picked, hide_names );
	});
	
	function cancel_scan_dlg()
	{
		$("#lib_scan_dlg").hide();
		if( scan_initial ){
			scan_initial = false;
			refresh_all();
		}
	}
	
	function scan( from_start )
	{
		if( busy || !db || $("#lib_scan_dlg").is(":visible") ){  return;  }
		scan_initial = !!from_start;
		show_busy( "listing folders...", 0 );
		jdb_top_folders( main, function(tops, err)
		{
			hide_busy();
			if( err ){
				status( "can't list folders: "+err );
				if( scan_initial ){
					scan_initial = false;
					refresh_all();
				}
				return;
			}
			scan_tops = tops;
			var saved = jdb_get_scan_folders( db );
			var htmls = "";
			for( var i=0; i<tops.length; i++ ){
				var chk = saved[tops[i].name] ? " checked" : "";
				htmls += "<label class='lib_scan_item'><input type='checkbox' data-i='"+i+"'"+chk+">"+lib_esc( tops[i].name )+"</label>";
			}
			if( tops.length==0 ){  htmls = "<div style='color:#888888;'>no music folders found</div>";  }
			$("#lib_scan_list").html( htmls );
			$("#lib_scan_dlg").css( "display", "flex" );
		});
	}
	
	function run_scan( picked, hide_names )
	{
		if( busy || !db ){  return;  }
		show_busy( "scanning folders...", 0 );
		jdb_scan( main, picked, function(n)
		{
			show_busy( "scanning folders... "+n+" songs", 0 );
		}, function(s)
		{
			var res = jdb_apply_scan( db, s, hide_names );
			//fill track and length on songs tagged before we stored them
			db.run( "UPDATE songs SET tags_read=0 WHERE missing=0 AND (track IS NULL OR length IS NULL)" );
			status( "scan done: "+res.found+" found, "+res.added+" new, "+res.changed+" changed, "
				+res.lost+" missing, "+res.back+" back"+( res.error ? ", error "+res.error : "" ) );
			save_db( function()
			{
				run_pending_tags( function()
				{
					refresh_all();
				});
			});
		});
	}
	
	
	// tags ///////////
	
	var tag_t0 = 0;
	var tag_left = "";
	
	function tag_msg( n, total )
	{
		return "tags "+n+" of "+total+tag_left;
	}
	
	//elapsed so far, then time left at that pace
	function tag_tick( done, total )
	{
		if( done==0 ){  return;  }
		var left = (Date.now()-tag_t0)/done * (total-done);
		var sec = Math.round( left/1000 );
		if( sec<0 ){  sec = 0;  }
		var m = Math.floor( sec/60 );
		var s = sec%60;
		tag_left = " ("+m+":"+(s<10 ? "0" : "")+s+")";
	}
	
	function run_pending_tags( doneFunc )
	{
		var todo = jdb_rows( db, "SELECT s.id, s.path FROM songs s WHERE s.missing=0 AND s.tags_read=0 AND s.folder_id IN (SELECT id FROM vis_folders) ORDER BY s.id" );
		var total = todo.length;
		if( total==0 ){
			hide_busy();
			if( doneFunc ){  doneFunc();  }
			return;
		}
		var done = 0;
		var offset = 0;
		tag_t0 = Date.now();
		tag_left = "";
		show_busy( tag_msg( 0, total ), 0 );
		
		function next_batch()
		{
			//estimate after a batch and its save, not before the first
			if( offset>0 ){
				tag_tick( done, total );
				show_busy( tag_msg( done, total ), (done/total)*100 );
			}
			if( offset>=total ){
				hide_busy();
				if( doneFunc ){  doneFunc();  }
				return;
			}
			var batch = todo.slice( offset, offset+TAG_BATCH );
			offset += batch.length;
			read_tag_batch( batch, total, done, function(updates, new_done)
			{
				done = new_done;
				apply_tag_batch( updates );
				save_db( next_batch );
			});
		}
		next_batch();
	}
	
	function read_tag_batch( batch, total, done, doneFunc )
	{
		var bi = 0;
		var active = 0;
		var updates = [];
		
		function pump()
		{
			while( active<TAG_LOADS && bi<batch.length ){
				active++;
				read_one( batch[bi++] );
			}
			if( active==0 && bi>=batch.length ){
				doneFunc( updates, done );
			}
		}
		
		function finish_one( upd )
		{
			updates.push( upd );
			active--;
			done++;
			show_busy( tag_msg( done, total ), (done/total)*100 );
			pump();
		}
		
		function read_one( s )
		{
			jdb_resolve( main, s.path, function(file)
			{
				//gone since the scan
				if( !file ){
					finish_one( { id: s.id, missing: 1 } );
					return;
				}
				jsmediatags.read( file, {
					onSuccess: function(res)
					{
						var t = res.tags;
						lib_mp3_length( file, function(len)
						{
							if( len==null ){  len = lib_parse_tlen( t.TLEN );  }
							finish_one( {
								id: s.id,
								title: t.title || null,
								artist: t.artist || null,
								album: t.album || null,
								year: t.year ? ""+t.year : null,
								track: lib_parse_track( t.track ),
								length: len
							});
						});
					},
					onError: function()
					{
						//no tags, still read length if mp3
						lib_mp3_length( file, function(len)
						{
							finish_one( { id: s.id, length: len } );
						});
					}
				});
			});
		}
		pump();
	}
	
	function apply_tag_batch( updates )
	{
		var stTag = db.prepare( "UPDATE songs SET title=?, artist=?, album=?, year=?, track=?, length=?, tags_read=1 WHERE id=?" );
		var stMiss = db.prepare( "UPDATE songs SET missing=1 WHERE id=?" );
		var stNone = db.prepare( "UPDATE songs SET length=?, tags_read=1 WHERE id=?" );
		db.run( "BEGIN" );
		try{
			for( var i=0; i<updates.length; i++ ){
				var u = updates[i];
				if( u.missing ){
					stMiss.run( [ u.id ] );
				}else
				if( u.title!==undefined ){
					stTag.run( [ u.title, u.artist, u.album, u.year, u.track, u.length, u.id ] );
				}else{
					stNone.run( [ u.length!=undefined ? u.length : null, u.id ] );
				}
			}
			db.run( "COMMIT" );
		}catch( ex ){
			console.log( "lib: tag batch save failed", ex );
			db.run( "ROLLBACK" );
		}
		stTag.free();
		stMiss.free();
		stNone.free();
	}
	
	
	// saving ///////////
	
	function save_db( doneFunc )
	{
		if( !db || !main ){
			if( doneFunc ){  doneFunc();  }
			return;
		}
		jdb_save( db, main, function(err)
		{
			if( err ){
				status( "save failed: "+err );
			}else{
				last_save = new Date().toLocaleTimeString();
			}
			if( doneFunc ){  doneFunc();  }
		});
	}
	
	
	// folders ///////////
	
	$("#lib_folder").on("change", function()
	{
		reset_collapse();
		refresh_list();
	});
	
	$("#lib_sort").on("change", function()
	{
		reset_collapse();
		refresh_list();
	});
	
	$("#btn_lib_all").on("click", function()
	{
		grp_all_collapsed = !grp_all_collapsed;
		grp_flipped = Object.create(null);
		refresh_list();
	});
	
	$("#btn_lib_hide").on("click", function()
	{
		var id = $("#lib_folder").val();
		if( busy || !db || !id ){  return;  }
		db.run( "UPDATE folders SET hidden=1 WHERE id=?", [ parseInt(id) ] );
		$("#lib_folder").val("");
		jdb_refresh_vis( db );
		refresh_all();
		save_db( refresh_counts );
	});
	
	$("#btn_lib_unhide").on("click", function()
	{
		var id = $("#lib_hidden").val();
		if( busy || !db || !id ){  return;  }
		db.run( "UPDATE folders SET hidden=0 WHERE id=?", [ parseInt(id) ] );
		jdb_refresh_vis( db );
		save_db( function()
		{
			run_pending_tags( function()
			{
				refresh_all();
			});
		});
	});
	
	function refresh_folders()
	{
		var sel = $("#lib_folder").val();
		var rows = jdb_rows( db, "SELECT id, path FROM vis_folders WHERE path!='' ORDER BY path" );
		var htmls = "<option value=''>all folders</option>";
		folder_paths = {};
		for( var i=0; i<rows.length; i++ ){
			folder_paths[rows[i].id] = rows[i].path;
			htmls += "<option value='"+rows[i].id+"'>"+lib_esc( rows[i].path )+"</option>";
		}
		$("#lib_folder").html( htmls );
		$("#lib_folder").val( folder_paths[sel]!=undefined ? sel : "" );
		
		rows = jdb_rows( db, "SELECT id, path FROM folders WHERE hidden=1 ORDER BY path" );
		htmls = rows.length ? "" : "<option value=''>no hidden folders</option>";
		for( var i=0; i<rows.length; i++ ){
			htmls += "<option value='"+rows[i].id+"'>hidden: "+lib_esc( rows[i].path )+"</option>";
		}
		$("#lib_hidden").html( htmls );
	}
	
	
	// list ///////////
	
	function reset_collapse()
	{
		grp_all_collapsed = false;
		grp_flipped = Object.create(null);
	}
	
	function grp_type( sort )
	{
		if( sort=="artist_song" || sort=="artist_album_track" ){  return "artist";  }
		if( sort=="folder_artist_song" || sort=="folder_track" || sort=="folder_song" ){  return "folder";  }
		return "";
	}
	
	function is_grp_collapsed( gkey )
	{
		var flipped = grp_flipped[gkey]!==undefined;
		return grp_all_collapsed ? !flipped : flipped;
	}
	
	$("#lib_search").on("input", function()
	{
		clearTimeout( search_timer );
		search_timer = setTimeout( function()
		{
			reset_collapse();
			refresh_list();
		}, SEARCH_MS );
	});
	
	function refresh_all()
	{
		if( !db ){  return;  }
		reset_collapse();
		last_where_key = "";
		last_grp_key = "";
		refresh_folders();
		refresh_list();
	}
	
	function refresh_counts()
	{
		if( !db ){  return;  }
		var r = jdb_rows( db, "SELECT sum(s.missing=0) AS songs, sum(s.missing=1) AS lost, sum(s.missing=0 AND s.tags_read=0) AS pend"
			+" FROM songs s WHERE s.folder_id IN (SELECT id FROM vis_folders)" )[0];
		var shown;
		if( list_rows.length<list_match ){
			shown = list_rows.length+" of "+list_match+" shown";
		}else{
			shown = list_match+" songs";
		}
		var htmls = shown;
		if( r.lost ){  htmls += " &nbsp; "+r.lost+" missing";  }
		if( r.pend ){  htmls += " &nbsp; "+r.pend+" tags pending";  }
		if( last_save!="" ){  htmls += " &nbsp; <span style='color:#888888;'>saved "+last_save+"</span>";  }
		$("#lib_counts").html( htmls );
	}
	
	//current folder and search, same for the list and its count
	function list_where()
	{
		var where = "s.missing=0";
		var params = [];
		
		//in a folder, any depth
		var fpath = folder_paths[ $("#lib_folder").val() ];
		if( fpath ){
			where += " AND (vf.path=? OR substr(vf.path,1,?)=?)";
			params.push( fpath, fpath.length+1, fpath+"/" );
		}
		
		//every word has to match somewhere
		var words = $.trim( $("#lib_search").val() ).split( /\s+/ );
		for( var i=0; i<words.length; i++ ){
			if( words[i]=="" ){  continue;  }
			var like = "%"+lib_like_esc( words[i] )+"%";
			where += " AND (s.title LIKE ? ESCAPE '\\' OR s.artist LIKE ? ESCAPE '\\' OR s.path LIKE ? ESCAPE '\\')";
			params.push( like, like, like );
		}
		return { where: where, params: params };
	}
	
	var last_where_key = "";
	var last_grp_key = "";
	
	function refresh_list()
	{
		if( !db ){  return;  }
		var sort = $("#lib_sort").val() || "artist_song";
		var gtype = grp_type( sort );
		if( gtype!="" ){
			$("#btn_lib_all").text( grp_all_collapsed ? "open all" : "collapse all" ).show();
		}else{
			$("#btn_lib_all").hide();
		}
		
		var q = list_where();
		var from = " songs s JOIN vis_folders vf ON vf.id=s.folder_id ";
		var key = q.where+"\t"+q.params.join("\t");
		var htmls = "";
		var i;
		
		if( gtype=="" ){
			if( key!=last_where_key ){
				list_match = jdb_rows( db, "SELECT count(*) AS n FROM"+from+"WHERE "+q.where, q.params )[0].n || 0;
				last_where_key = key;
			}
			list_rows = jdb_rows( db, "SELECT s.id, s.path, s.title, s.artist, s.album, s.year, s.track, s.size, s.length FROM"+from+"WHERE "+q.where
				+" ORDER BY "+list_order()+" LIMIT "+LIST_MAX, q.params );
			for( i=0; i<list_rows.length; i++ ){
				htmls += "<div class='lib_song' draggable='true' data-i='"+i+"'>"+song_line( list_rows[i], sort )+"</div>";
			}
		}else{
			var gexpr = gtype=="artist" ? "LOWER(COALESCE(s.artist,''))" : "vf.id";
			var gkey = key+"\t"+gtype;
			if( gkey!=last_grp_key ){
				if( gtype=="artist" ){
					list_groups = jdb_rows( db, "SELECT LOWER(COALESCE(s.artist,'')) AS gkey, MIN(s.artist) AS gname, count(*) AS n FROM"+from
						+"WHERE "+q.where+" GROUP BY gkey ORDER BY CASE WHEN gkey='' THEN 1 ELSE 0 END, gkey", q.params );
				}else{
					list_groups = jdb_rows( db, "SELECT vf.id AS gkey, vf.path AS gname, count(*) AS n FROM"+from
						+"WHERE "+q.where+" GROUP BY vf.id ORDER BY CASE WHEN vf.path IS NULL OR vf.path='' THEN 1 ELSE 0 END, vf.path COLLATE NOCASE", q.params );
				}
				last_grp_key = gkey;
				list_match = 0;
				for( i=0; i<list_groups.length; i++ ){  list_match += list_groups[i].n;  }
				last_where_key = key;
			}
			var exp = [];
			var col = [];
			for( i=0; i<list_groups.length; i++ ){
				if( is_grp_collapsed( list_groups[i].gkey ) ){
					col.push( list_groups[i].gkey );
				}else{
					exp.push( list_groups[i].gkey );
				}
			}
			if( exp.length==0 ){
				list_rows = [];
			}else{
				var sw = q.where;
				var sp = q.params.slice();
				if( col.length>0 ){
					var use_in = exp.length<=col.length;
					var pick = use_in ? exp : col;
					var qms = [];
					for( i=0; i<pick.length; i++ ){
						qms.push( "?" );
						sp.push( pick[i] );
					}
					sw += " AND "+gexpr+(use_in ? " IN (" : " NOT IN (")+qms.join(",")+")";
				}
				list_rows = jdb_rows( db, "SELECT s.id, s.path, s.title, s.artist, s.album, s.year, s.track, s.size, s.length, "+gexpr+" AS gkey FROM"+from
					+"WHERE "+sw+" ORDER BY "+list_order()+" LIMIT "+LIST_MAX, sp );
			}
			var by_grp = Object.create(null);
			for( i=0; i<list_rows.length; i++ ){
				var rk = list_rows[i].gkey;
				if( !by_grp[rk] ){  by_grp[rk] = [];  }
				by_grp[rk].push( i );
			}
			var g, is_col, gname, tog, idxs, j;
			for( i=0; i<list_groups.length; i++ ){
				g = list_groups[i];
				is_col = is_grp_collapsed( g.gkey );
				gname = (g.gname!=null && g.gname!=="") ? g.gname : (gtype=="artist" ? "(no artist)" : "(root)");
				tog = is_col ? "&#9656;" : "&#9662;";
				htmls += "<div class='lib_grp' data-gi='"+i+"'><span class='lib_grp_tog'>"+tog+"</span>"+lib_esc(gname)+"<span class='lib_grp_cnt'>("+g.n+")</span></div>";
				if( !is_col && by_grp[g.gkey] ){
					idxs = by_grp[g.gkey];
					for( j=0; j<idxs.length; j++ ){
						htmls += "<div class='lib_song' draggable='true' data-i='"+idxs[j]+"'>"+song_line( list_rows[idxs[j]], sort )+"</div>";
					}
				}
			}
		}
		$("#lib_list").html( htmls );
		refresh_counts();
	}
	
	//order clause for the current sort, blanks last, then title, then path
	function list_order()
	{
		var sort = $("#lib_sort").val() || "artist_song";
		var song = "CASE WHEN s.title IS NOT NULL AND s.title!='' THEN s.title ELSE "+sql_filename()+" END";
		var parts = [];
		var fields = sort_fields( sort );
		var i, f;
		for( i=0; i<fields.length; i++ ){
			f = fields[i];
			if( f=="track" ){
				parts.push( "CASE WHEN s.track IS NULL THEN 1 ELSE 0 END" );
				parts.push( "s.track" );
			}else
			if( f=="artist" ){  parts.push( sql_text_key("s.artist") );  }else
			if( f=="album" ){  parts.push( sql_text_key("s.album") );  }else
			if( f=="year" ){  parts.push( sql_text_key("s.year") );  }else
			if( f=="folder" ){  parts.push( sql_text_key("vf.path") );  }else
			if( f=="filename" ){  parts.push( sql_text_key( sql_filename() ) );  }else
			if( f=="song" ){  parts.push( sql_text_key( song ) );  }
		}
		parts.push( "s.title COLLATE NOCASE" );
		parts.push( "s.path" );
		return parts.join( ", " );
	}
	
	function sql_filename()
	{
		return "CASE WHEN vf.path IS NULL OR vf.path='' THEN s.path ELSE substr(s.path, length(vf.path)+2) END";
	}
	
	//blank or missing values go last, then the text itself
	function sql_text_key( expr )
	{
		return "CASE WHEN ("+expr+") IS NULL OR ("+expr+")='' THEN 1 ELSE 0 END, ("+expr+") COLLATE NOCASE";
	}
	
	function sort_fields( sort )
	{
		if( sort=="artist_album_track" ){  return ["artist","album","track"];  }
		if( sort=="song" ){  return ["song"];  }
		if( sort=="year_artist_song" ){  return ["year","artist","song"];  }
		if( sort=="folder_artist_song" ){  return ["folder","artist","song"];  }
		if( sort=="folder_track" ){  return ["folder","track"];  }
		if( sort=="folder_song" ){  return ["folder","song"];  }
		if( sort=="filename" ){  return ["filename"];  }
		return ["artist","song"];
	}
	
	function song_line( row, sort )
	{
		var fields = sort_fields( sort );
		var in_sort = {};
		var parts = [];
		var i, f, v, fn, extras, line;
		fn = jdb_base_name( row.path );
		for( i=0; i<fields.length; i++ ){
			f = fields[i];
			in_sort[f] = true;
			v = sort_field_value( row, f, fn );
			if( v!="" ){  parts.push( v );  }
		}
		if( !in_sort.artist && row.artist ){  parts.push( row.artist );  }
		if( !in_sort.song ){
			if( row.title ){
				parts.push( row.title );
			}else
			if( !in_sort.filename ){
				parts.push( fn );
			}
		}
		if( !row.artist && !row.title && !in_sort.filename ){
			for( i=0; i<parts.length; i++ ){
				if( parts[i]==fn ){  break;  }
			}
			if( i==parts.length ){  parts.push( fn );  }
		}
		if( parts.length==0 ){  parts.push( fn );  }
		line = lib_esc( parts.join(" - ") );
		extras = [];
		if( !in_sort.album && row.album ){  extras.push( row.album );  }
		if( !in_sort.year && row.year ){  extras.push( row.year );  }
		if( extras.length>0 ){
			line += "<span class='lib_extra'>["+lib_esc( extras.join(", ") )+"]</span>";
		}
		return line;
	}
	
	function sort_field_value( row, key, fn )
	{
		if( key=="artist" ){  return row.artist || "";  }
		if( key=="album" ){  return row.album || "";  }
		if( key=="year" ){  return row.year || "";  }
		if( key=="song" ){  return row.title || fn;  }
		if( key=="folder" ){
			var slash = row.path.lastIndexOf("/");
			return slash<0 ? "" : row.path.substring( 0, slash );
		}
		if( key=="filename" ){  return fn;  }
		if( key=="track" ){  return lib_pad_track( row.track );  }
		return "";
	}
	
	
	// song panel and adding songs to the player ///////////
	
	function panel_row( label, val )
	{
		if( val==null || val==="" ){  return "";  }
		return "<tr><td>"+label+"</td><td>"+lib_esc( val )+"</td></tr>";
	}
	
	function set_panel_art( url, is_blob )
	{
		if( panel_art_url ){
			URL.revokeObjectURL( panel_art_url );
			panel_art_url = "";
		}
		if( is_blob ){  panel_art_url = url;  }
		$("#lib_panel_art").attr( "src", url );
	}
	
	function hide_panel()
	{
		panel_req++;
		panel_song_id = null;
		$("#lib_panel").hide();
		set_panel_art( "", false );
	}
	
	function show_panel( row )
	{
		if( panel_song_id===row.id && $("#lib_panel").is(":visible") ){  return;  }
		var req = ++panel_req;
		panel_song_id = row.id;
		var fn = jdb_base_name( row.path );
		var slash = row.path.lastIndexOf("/");
		var folder = slash<0 ? "(root)" : row.path.substring( 0, slash );
		var htmls = "<table>"
			+panel_row( "Title", row.title )
			+panel_row( "Artist", row.artist )
			+panel_row( "Album", row.album )
			+panel_row( "Year", row.year )
			+panel_row( "Track", row.track!=null ? ""+row.track : "" )
			+panel_row( "Length", lib_fmt_len( row.length ) )
			+panel_row( "Folder", folder )
			+panel_row( "File", fn )
			+panel_row( "Size", lib_fmt_size( row.size ) )
			+"</table>";
		$("#lib_panel_info").html( htmls );
		set_panel_art( BLANK_ART, false );
		$("#lib_panel").show();
		
		jdb_resolve( main, row.path, function(file)
		{
			if( req!=panel_req || !file ){  return;  }
			jsmediatags.read( file, {
				onSuccess: function(res)
				{
					if( req!=panel_req ){  return;  }
					var pic = res.tags && res.tags.picture;
					if( pic && pic.data ){
						var fmt = pic.format || "image/jpeg";
						if( fmt.indexOf("/")<0 ){  fmt = "image/"+fmt;  }
						var url = URL.createObjectURL( new Blob( [ new Uint8Array(pic.data) ], { type: fmt } ) );
						set_panel_art( url, true );
					}
				},
				onError: function(){}
			});
		});
	}
	
	$("#lib_panel_close").on("click", function()
	{
		hide_panel();
	});
	
	$("#lib_list").on("click", ".lib_grp", function()
	{
		var g = list_groups[ $(this).data("gi") ];
		if( !g ){  return;  }
		if( grp_flipped[g.gkey]!==undefined ){
			delete grp_flipped[g.gkey];
		}else{
			grp_flipped[g.gkey] = g.gkey;
		}
		if( Object.keys(grp_flipped).length>=list_groups.length && list_groups.length>0 ){
			grp_all_collapsed = !grp_all_collapsed;
			grp_flipped = Object.create(null);
		}
		refresh_list();
	});
	
	$("#lib_list").on("click", ".lib_song", function()
	{
		var row = list_rows[ $(this).data("i") ];
		if( !row ){  return;  }
		show_panel( row );
	});
	
	$("#lib_list").on("dblclick", ".lib_song", function()
	{
		var row = list_rows[ $(this).data("i") ];
		var el = $(this);
		if( !row ){  return;  }
		var op = window.opener;
		if( !op || op.closed || !op.jb_add_file ){
			status( "player not found, open the library from the player" );
			return;
		}
		jdb_resolve( main, row.path, function(file)
		{
			if( !file ){
				status( "can't open "+row.path );
				return;
			}
			if( op.jb_add_file( file, who ) ){
				//show it went in
				el.addClass( "lib_added" );
				setTimeout( function(){  el.removeClass( "lib_added" );  }, 400 );
			}else{
				status( "player is locked" );
			}
		});
	});
	
	//player tells library drags from other text by the type and marker
	$("#lib_list").on("dragstart", ".lib_song", function(evt)
	{
		var row = list_rows[ $(this).data("i") ];
		if( !row ){  return;  }
		var dt = evt.originalEvent.dataTransfer;
		dt.setData( JDB_DRAG_TYPE, row.path );
		dt.setData( "text/plain", JDB_DRAG_PREFIX+row.path );
		dt.effectAllowed = "copy";
	});
}


//track number from a tag, "3/12" is 3
function lib_parse_track( v )
{
	if( v==null || v==="" ){  return null;  }
	if( typeof v=="object" && v.data!=undefined ){  v = v.data;  }
	var n = parseInt( String(v), 10 );
	if( isNaN(n) ){  return null;  }
	return n;
}

//track for display, always at least two digits
function lib_pad_track( t )
{
	if( t==null || t==="" ){  return "";  }
	var n = parseInt( t, 10 );
	if( isNaN(n) ){  return "";  }
	return (n<10 ? "0" : "")+n;
}

//text safe for html
function lib_esc( s )
{
	return String(s).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" ).replace( />/g, "&gt;" ).replace( /"/g, "&quot;" ).replace( /'/g, "&#39;" );
}

//text safe inside a like pattern
function lib_like_esc( s )
{
	return s.replace( /\\/g, "\\\\" ).replace( /%/g, "\\%" ).replace( /_/g, "\\_" );
}

//length in m:ss
function lib_fmt_len( sec )
{
	if( sec==null || !(sec>0) ){  return "";  }
	var s = Math.round( sec );
	var m = Math.floor( s/60 );
	var r = s%60;
	return m+":"+(r<10 ? "0" : "")+r;
}

//file size for display
function lib_fmt_size( bytes )
{
	if( bytes==null ){  return "";  }
	if( bytes<1024 ){  return bytes+" B";  }
	if( bytes<1048576 ){  return (bytes/1024).toFixed(1)+" KB";  }
	return (bytes/1048576).toFixed(1)+" MB";
}

//TLEN tag in milliseconds to seconds
function lib_parse_tlen( v )
{
	if( v==null || v==="" ){  return null;  }
	if( typeof v=="object" && v.data!=undefined ){  v = v.data;  }
	var ms = parseInt( String(v), 10 );
	if( isNaN(ms) || ms<=0 ){  return null;  }
	return ms/1000;
}

var MP3_RATES1 = [ 0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0 ];
var MP3_RATES1_L2 = [ 0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0 ];
var MP3_RATES1_L1 = [ 0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0 ];
var MP3_RATES2 = [ 0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0 ];
var MP3_RATES2_L1 = [ 0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0 ];
var MP3_SRATES = { 3: [44100,48000,32000], 2: [22050,24000,16000], 0: [11025,12000,8000] };

//read mp3 length in seconds from the first chunk past any id3v2 tag
function lib_mp3_length( file, doneFunc )
{
	if( !file || !file.name || file.name.toLowerCase().slice(-4)!=".mp3" ){
		doneFunc( null );
		return;
	}
	file.slice( 0, MP3_CHUNK ).arrayBuffer().then( function(buf)
	{
		var b = new Uint8Array( buf );
		var tag_end = lib_id3v2_size( b );
		if( tag_end+4096>b.length && b.length==MP3_CHUNK && tag_end<file.size ){
			file.slice( tag_end, tag_end+MP3_CHUNK ).arrayBuffer().then( function(buf2)
			{
				doneFunc( lib_mp3_parse( new Uint8Array(buf2), 0, file.size-tag_end ) );
			}, function(){  doneFunc( null );  });
			return;
		}
		doneFunc( lib_mp3_parse( b, tag_end, file.size-tag_end ) );
	}, function(){  doneFunc( null );  });
}

function lib_id3v2_size( b )
{
	if( b.length<10 ){  return 0;  }
	if( b[0]!=0x49 || b[1]!=0x44 || b[2]!=0x33 ){  return 0;  }
	if( b[3]==0xff || b[4]==0xff ){  return 0;  }
	if( (b[6]&0x80) || (b[7]&0x80) || (b[8]&0x80) || (b[9]&0x80) ){  return 0;  }
	var sz = ((b[6]&0x7f)<<21) | ((b[7]&0x7f)<<14) | ((b[8]&0x7f)<<7) | (b[9]&0x7f);
	return 10 + sz + ( (b[5]&0x10) ? 10 : 0 );
}

function lib_u32be( b, i )
{
	return ((b[i]<<24)>>>0) + (b[i+1]<<16) + (b[i+2]<<8) + b[i+3];
}

function lib_tag4( b, i, s )
{
	return b[i]==s.charCodeAt(0) && b[i+1]==s.charCodeAt(1) && b[i+2]==s.charCodeAt(2) && b[i+3]==s.charCodeAt(3);
}

function lib_mp3_frame( b, i )
{
	if( i+4>b.length ){  return null;  }
	if( b[i]!=0xff || (b[i+1]&0xe0)!=0xe0 ){  return null;  }
	var ver = (b[i+1]>>3) & 3;
	var lay = (b[i+1]>>1) & 3;
	var bi = (b[i+2]>>4) & 15;
	var si = (b[i+2]>>2) & 3;
	var pad = (b[i+2]>>1) & 1;
	var chan = (b[i+3]>>6) & 3;
	if( ver==1 || lay==0 || bi==0 || bi==15 || si==3 ){  return null;  }
	var sr = MP3_SRATES[ver][si];
	var kbps;
	if( ver==3 ){
		kbps = lay==3 ? MP3_RATES1_L1[bi] : (lay==2 ? MP3_RATES1_L2[bi] : MP3_RATES1[bi]);
	}else{
		kbps = lay==3 ? MP3_RATES2_L1[bi] : MP3_RATES2[bi];
	}
	if( !kbps || !sr ){  return null;  }
	var spf = lay==3 ? 384 : ( (lay==2 || ver==3) ? 1152 : 576 );
	var fsize = lay==3
		? Math.floor( (12*kbps*1000/sr + pad) * 4 )
		: Math.floor( (spf/8)*(kbps*1000)/sr + pad );
	if( fsize<4 ){  return null;  }
	return { ver: ver, lay: lay, si: si, sr: sr, kbps: kbps, spf: spf, fsize: fsize, chan: chan };
}

function lib_mp3_parse( b, start, audio_bytes )
{
	var i, f, f2, side, xo, flags, frames;
	for( i=start; i+4<=b.length; i++ ){
		f = lib_mp3_frame( b, i );
		if( !f ){  continue;  }
		//confirm a second frame right after when the chunk reaches it
		if( i+f.fsize+4<=b.length ){
			f2 = lib_mp3_frame( b, i+f.fsize );
			if( !f2 || f2.ver!=f.ver || f2.lay!=f.lay || f2.si!=f.si ){  continue;  }
		}
		//Xing or Info frame count
		if( f.lay==1 ){
			side = (f.ver==3) ? (f.chan==3 ? 17 : 32) : (f.chan==3 ? 9 : 17);
			xo = i + 4 + side;
			if( xo+12<=b.length && (lib_tag4(b,xo,"Xing") || lib_tag4(b,xo,"Info")) ){
				flags = lib_u32be( b, xo+4 );
				if( flags&1 ){
					frames = lib_u32be( b, xo+8 );
					if( frames>0 ){  return frames*f.spf/f.sr;  }
				}
			}
		}
		//VBRI frame count
		xo = i + 36;
		if( xo+18<=b.length && lib_tag4(b,xo,"VBRI") ){
			frames = lib_u32be( b, xo+14 );
			if( frames>0 ){  return frames*f.spf/f.sr;  }
		}
		//CBR from remaining size and bitrate
		if( audio_bytes>0 ){
			return (audio_bytes - (i-start)) * 8 / (f.kbps*1000);
		}
		return null;
	}
	return null;
}
